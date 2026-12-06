import httpStatus from 'http-status';
import mongoose, { ClientSession, Types } from 'mongoose';
import AppError from '../../error/AppError';
import { EMPTY_ICON_INFO, iconInfoOf, InvalidImageError, processIcon, toIconJson } from '../../utils/image';
import { displayFileName } from '../../utils/fileName';
import { deleteMedia, MEDIA_FOLDERS, saveMedia, toPublicMediaUrl } from '../../storage';
import { Category } from '../category/category.model';
import { TCategory } from '../category/category.interface';
import { Practice } from '../practice/practice.model';
import { PRACTICE_STATUS } from '../practice/practice.constants';
import { auditLogService, diff, TAuditEntry } from '../auditLog/auditLog.service';
import { AUDIT_ACTION } from '../auditLog/auditLog.constants';

type CategoryDoc = TCategory & { _id: Types.ObjectId; createdAt?: Date; updatedAt?: Date };

const notFound = () => new AppError(httpStatus.NOT_FOUND, 'Category not found');
const badRequest = (message: string) => new AppError(httpStatus.BAD_REQUEST, message);

// "For sleep" → "for-sleep"; Lithuanian letters lose their accents (ė → e).
export const slugify = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'category';

// First free slug: base, base-2, base-3, … (ignoring the category itself).
const uniqueSlug = async (name: string, exceptId?: Types.ObjectId, session?: ClientSession) => {
  const base = slugify(name);
  const taken = new Set(
    (
      await Category.find({ slug: { $regex: `^${base}(-\\d+)?$` }, ...(exceptId && { _id: { $ne: exceptId } }) })
        .select('slug')
        .session(session ?? null)
        .lean()
    ).map((c) => c.slug),
  );
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
};

const isDuplicateSlug = (err: unknown) =>
  (err as { code?: number })?.code === 11000 && JSON.stringify((err as { keyPattern?: unknown }).keyPattern ?? {}).includes('slug');

// Two admins creating "For sleep" at once: the unique index rejects the
// second insert; retry with the next free slug.
const withSlugRetry = async <T>(fn: () => Promise<T>): Promise<T> => {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (!isDuplicateSlug(err) || attempt >= 4) throw err;
    }
  }
};

// published / draft session counts per category (live practices only).
const sessionCounts = async (ids?: Types.ObjectId[]) => {
  const rows = await Practice.aggregate<{ _id: { category: Types.ObjectId; status: string }; n: number }>([
    { $match: { deletedAt: null, 'meditation.categoryId': ids ? { $in: ids } : { $ne: null } } },
    { $group: { _id: { category: '$meditation.categoryId', status: '$status' }, n: { $sum: 1 } } },
  ]);
  const counts = new Map<string, { published: number; draft: number; total: number }>();
  for (const { _id, n } of rows) {
    const key = _id.category.toString();
    const c = counts.get(key) ?? { published: 0, draft: 0, total: 0 };
    if (_id.status === PRACTICE_STATUS.PUBLISHED) c.published += n;
    else c.draft += n;
    c.total += n;
    counts.set(key, c);
  }
  return counts;
};

const toJson = (c: CategoryDoc, counts?: { published: number; draft: number; total: number }) => ({
  id: c._id.toString(),
  name: c.name,
  description: c.description,
  slug: c.slug,
  iconUrl: toPublicMediaUrl(c.iconUrl),
  // { url, fileName, sizeBytes, width, height, format } or null
  icon: toIconJson(c.iconUrl, c),
  color: c.color ?? null,
  sortOrder: c.sortOrder,
  // "8 sessions" / "5 published · 1 draft"
  sessions: counts ?? { published: 0, draft: 0, total: 0 },
  updatedAt: c.updatedAt ?? null,
});

const list = async () => {
  const [categories, counts] = await Promise.all([
    Category.find().sort({ sortOrder: 1, name: 1 }).lean<CategoryDoc[]>(),
    sessionCounts(),
  ]);
  return categories.map((c) => toJson(c, counts.get(c._id.toString())));
};

const getOne = async (id: string | Types.ObjectId) => {
  const c = await Category.findById(id).lean<CategoryDoc>();
  if (!c) throw notFound();
  return toJson(c, (await sessionCounts([c._id])).get(c._id.toString()));
};

type CategoryInput = { name?: string; description?: string; color?: string | null; sortOrder?: number };
const AUDITED = ['name', 'slug', 'description', 'color', 'sortOrder'];

const create = async (adminId: string, input: Required<Pick<CategoryInput, 'name'>> & CategoryInput) => {
  const id = await withSlugRetry(() =>
    mongoose.connection.transaction(async (session) => {
      const [c] = await Category.create(
        [
          {
            name: input.name,
            description: input.description ?? '',
            slug: await uniqueSlug(input.name, undefined, session),
            ...(input.color && { color: input.color }),
            // New categories go to the end of the Library grid by default.
            sortOrder: input.sortOrder ?? ((await Category.findOne().sort({ sortOrder: -1 }).session(session))?.sortOrder ?? -1) + 1,
          },
        ],
        { session },
      );
      await auditLogService.record(
        adminId,
        { entityType: 'category', entityId: c._id, action: AUDIT_ACTION.CREATED, entityName: c.name, changes: { after: { name: c.name, slug: c.slug, description: c.description } } },
        session,
      );
      return c._id;
    }),
  );
  return getOne(id);
};

// Renaming regenerates the slug ("Set automatically from the name").
const update = async (adminId: string, id: string, input: CategoryInput) => {
  await withSlugRetry(() =>
    mongoose.connection.transaction(async (session) => {
      const c = await Category.findById(id).session(session);
      if (!c) throw notFound();
      const before = { name: c.name, slug: c.slug, description: c.description, color: c.color ?? null, sortOrder: c.sortOrder };

      if (input.name !== undefined && input.name !== c.name) {
        c.name = input.name;
        if (slugify(input.name) !== slugify(before.name)) c.slug = await uniqueSlug(input.name, c._id, session);
      }
      if (input.description !== undefined) c.description = input.description;
      if (input.color !== undefined) c.color = input.color ?? undefined;
      if (input.sortOrder !== undefined) c.sortOrder = input.sortOrder;
      await c.save({ session });

      const after = { name: c.name, slug: c.slug, description: c.description, color: c.color ?? null, sortOrder: c.sortOrder };
      const changes = diff(before, after, AUDITED);
      if (Object.keys(changes).length) {
        const action = Object.keys(changes).every((k) => k === 'description') ? AUDIT_ACTION.DESCRIPTION_EDITED : AUDIT_ACTION.EDITED;
        await auditLogService.record(adminId, { entityType: 'category', entityId: c._id, action, entityName: c.name, changes }, session);
      }
    }),
  );
  return getOne(id);
};

// `file: null` removes the icon ("Remove").
const setIcon = async (adminId: string, id: string, file: { buffer: Buffer; originalname?: string } | null | undefined) => {
  if (file !== null && !file?.buffer?.length) throw badRequest('An icon file is required');
  if (!(await Category.exists({ _id: id }))) throw notFound();

  let key = '';
  let info = EMPTY_ICON_INFO;
  if (file) {
    const processed = await processIcon(file.buffer).catch((err) => {
      throw err instanceof InvalidImageError ? badRequest(err.message) : err;
    });
    info = iconInfoOf(processed, displayFileName(file.originalname, `icon.${processed.extension}`));
    key = await saveMedia(MEDIA_FOLDERS.categoryIcons, processed.extension, processed.body, processed.contentType);
  }

  let old = '';
  try {
    await mongoose.connection.transaction(async (session) => {
      const c = await Category.findById(id).session(session);
      if (!c) throw notFound();
      old = c.iconUrl;
      c.iconUrl = key;
      Object.assign(c, info);
      await c.save({ session });
      await auditLogService.record(
        adminId,
        { entityType: 'category', entityId: c._id, action: AUDIT_ACTION.ICON_REPLACED, entityName: c.name, changes: { iconUrl: { from: old || null, to: key || null } } },
        session,
      );
    });
  } catch (err) {
    await deleteMedia(key);
    throw err;
  }

  if (old && old !== key) await deleteMedia(old);
  return getOne(id);
};

// RESTRICT: refused while any practice, even a soft-deleted one, uses it.
const remove = async (adminId: string, id: string) => {
  let icon = '';
  await mongoose.connection.transaction(async (session) => {
    const c = await Category.findById(id).session(session);
    if (!c) throw notFound();
    const inUse = await Practice.countDocuments({ 'meditation.categoryId': c._id }).session(session);
    if (inUse) {
      throw new AppError(
        httpStatus.CONFLICT,
        `This category still has ${inUse} session${inUse === 1 ? '' : 's'}. Move them to another category first.`,
      );
    }
    icon = c.iconUrl;
    await Category.deleteOne({ _id: c._id }, { session });
    await auditLogService.record(
      adminId,
      { entityType: 'category', entityId: c._id, action: AUDIT_ACTION.DELETED, entityName: c.name, changes: { before: { name: c.name, slug: c.slug } } },
      session,
    );
  });
  await deleteMedia(icon);
};

// "Move sessions & delete": ⚛ every practice of this category (including
// soft-deleted ones) moves to the target, then the category is deleted.
// Sessions are never deleted with a category.
const moveAndDelete = async (adminId: string, id: string, targetId: string) => {
  if (id === targetId) throw badRequest('Choose a different category to move the sessions to');

  let icon = '';
  const result = await mongoose.connection.transaction(async (session) => {
    // Sequential: operations in one transaction must not run in parallel.
    const source = await Category.findById(id).session(session);
    const target = await Category.findById(targetId).session(session);
    if (!source) throw notFound();
    if (!target) throw badRequest('Target category not found');

    const practices = await Practice.find({ 'meditation.categoryId': source._id }).select('_id title').session(session).lean();
    const ids = practices.map((p) => p._id);
    if (ids.length) {
      await Practice.updateMany(
        { _id: { $in: ids } },
        { $set: { 'meditation.categoryId': target._id, updatedBy: new Types.ObjectId(adminId) } },
        { session },
      );
    }

    icon = source.iconUrl;
    await Category.deleteOne({ _id: source._id }, { session });

    const entries: TAuditEntry[] = [
      ...practices.map((p) => ({
        entityType: 'practice' as const,
        entityId: p._id,
        action: AUDIT_ACTION.MOVED_CATEGORY,
        entityName: p.title,
        changes: { categoryId: { from: source._id.toString(), to: target._id.toString() }, toCategoryName: target.name },
      })),
      {
        entityType: 'category',
        entityId: source._id,
        action: AUDIT_ACTION.DELETED,
        entityName: source.name,
        changes: { before: { name: source.name, slug: source.slug }, movedSessionsTo: target._id.toString(), movedCount: ids.length },
      },
    ];
    await auditLogService.record(adminId, entries, session);
    return { movedCount: ids.length, target: target._id };
  });

  await deleteMedia(icon);
  return { movedCount: result.movedCount, target: await getOne(result.target) };
};

export const studioCategoryService = {
  list,
  getOne,
  create,
  update,
  setIcon,
  remove,
  moveAndDelete,
};
