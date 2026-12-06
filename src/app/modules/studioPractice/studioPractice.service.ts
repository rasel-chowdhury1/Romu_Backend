import fs from 'fs/promises';
import httpStatus from 'http-status';
import mongoose, { ClientSession, HydratedDocument, Types } from 'mongoose';
import AppError from '../../error/AppError';
import { escapeRegex } from '../../utils/escapeRegex';
import { InvalidAudioError, probeAudio } from '../../utils/audioProbe';
import { iconInfoOf, InvalidImageError, processCover, processIcon } from '../../utils/image';
import { displayFileName } from '../../utils/fileName';
import { deleteMedia, MEDIA_FOLDERS, saveMedia, saveMediaFile, toSignedMediaUrl } from '../../storage';
import { Practice } from '../practice/practice.model';
import { TPractice } from '../practice/practice.interface';
import { PRACTICE_STATUS, PRACTICE_TYPE, PracticeType } from '../practice/practice.constants';
import { CategoryMap, CategoryDoc, PracticeDoc } from '../practice/practice.serializer';
import { Category } from '../category/category.model';
import { auditLogService, diff, TAuditEntry } from '../auditLog/auditLog.service';
import { AUDIT_ACTION } from '../auditLog/auditLog.constants';
import { toStudioDetail, toStudioRow } from './studioPractice.serializer';
import { BulkAction, SKIP_REASONS, STUDIO_PAGE_SIZE, StatusFilter } from './studioPractice.constants';

type PracticeDocument = HydratedDocument<TPractice>;
type Id = Types.ObjectId | string;
type SkipReason = (typeof SKIP_REASONS)[keyof typeof SKIP_REASONS];

const notFound = () => new AppError(httpStatus.NOT_FOUND, 'Practice not found');
const badRequest = (message: string) => new AppError(httpStatus.BAD_REQUEST, message);

// Soft-deleted practices don't exist for the Studio either.
const findLive = (id: Id, session?: ClientSession) =>
  Practice.findOne({ _id: id, deletedAt: null }).session(session ?? null);

const categoryMap = async (ids: (Types.ObjectId | undefined)[]): Promise<CategoryMap> => {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  const categories = unique.length ? await Category.find({ _id: { $in: unique } }).lean<CategoryDoc[]>() : [];
  return new Map(categories.map((c) => [c._id.toString(), c]));
};

// A meditation needs its audio and its cover before it can go live.
// Breathing exercises only need their (schema-required) pattern.
const publishBlocker = (p: Pick<TPractice, 'type' | 'imageUrl' | 'meditation'>): SkipReason | null => {
  if (p.type !== PRACTICE_TYPE.MEDITATION) return null;
  if (!p.meditation?.audioUrl) return SKIP_REASONS.NEEDS_AUDIO;
  if (!p.imageUrl) return SKIP_REASONS.NEEDS_COVER;
  return null;
};

const BLOCKER_MESSAGES: Partial<Record<SkipReason, string>> = {
  [SKIP_REASONS.NEEDS_AUDIO]: 'Upload the audio before publishing this meditation',
  [SKIP_REASONS.NEEDS_COVER]: 'Add a cover image before publishing this meditation',
};

// ---- audit ----------------------------------------------------------------

const EDITED_FIELDS = ['title', 'narratorName', 'style', 'subtitle', 'inhaleSec', 'holdInSec', 'exhaleSec', 'holdOutSec'];

const snapshot = (p: TPractice) => ({
  title: p.title,
  description: p.description,
  status: p.status,
  isFeatured: p.isFeatured,
  isRecommended: p.isRecommended,
  categoryId: p.meditation?.categoryId?.toString() ?? null,
  narratorName: p.meditation?.narratorName ?? null,
  style: p.meditation?.style ?? null,
  subtitle: p.breathing?.subtitle ?? null,
  inhaleSec: p.breathing?.inhaleSec ?? null,
  holdInSec: p.breathing?.holdInSec ?? null,
  exhaleSec: p.breathing?.exhaleSec ?? null,
  holdOutSec: p.breathing?.holdOutSec ?? null,
});
type Snapshot = ReturnType<typeof snapshot>;

const toggle = (
  entityId: Id,
  field: 'status' | 'isFeatured' | 'isRecommended',
  before: unknown,
  after: unknown,
  on: TAuditEntry['action'],
  off: TAuditEntry['action'],
  isOn: (v: unknown) => boolean,
): TAuditEntry[] =>
  before === after
    ? []
    : [{ entityType: 'practice', entityId, action: isOn(after) ? on : off, changes: { [field]: { from: before, to: after } } }];

// One entry per kind of change, each with its own before/after, named after
// the practice's title once the change is applied (D4 snapshot).
const auditEntries = (id: Id, before: Snapshot, after: Snapshot): TAuditEntry[] =>
  changeEntries(id, before, after).map((e) => ({ ...e, entityName: after.title }));

const changeEntries = (id: Id, before: Snapshot, after: Snapshot): TAuditEntry[] => {
  const entries: TAuditEntry[] = [];
  const b = before as unknown as Record<string, unknown>;
  const a = after as unknown as Record<string, unknown>;
  const push = (action: TAuditEntry['action'], fields: string[]) => {
    const changes = diff(b, a, fields);
    if (Object.keys(changes).length) entries.push({ entityType: 'practice', entityId: id, action, changes });
  };

  push(AUDIT_ACTION.EDITED, EDITED_FIELDS);
  push(AUDIT_ACTION.DESCRIPTION_EDITED, ['description']);
  push(AUDIT_ACTION.MOVED_CATEGORY, ['categoryId']);
  entries.push(
    ...toggle(id, 'status', before.status, after.status, AUDIT_ACTION.PUBLISHED, AUDIT_ACTION.UNPUBLISHED, (v) => v === PRACTICE_STATUS.PUBLISHED),
    ...toggle(id, 'isFeatured', before.isFeatured, after.isFeatured, AUDIT_ACTION.FEATURED, AUDIT_ACTION.UNFEATURED, Boolean),
    ...toggle(id, 'isRecommended', before.isRecommended, after.isRecommended, AUDIT_ACTION.RECOMMENDED, AUDIT_ACTION.UNRECOMMENDED, Boolean),
  );
  return entries;
};

// ---- shared write steps ----------------------------------------------------

// "Only one session can be featured": un-feature the current one first (same
// transaction; the partial unique index backs this up). Returns the practice
// it replaced so the Studio can say "Turning this on replaced …".
const takeFeatured = async (p: PracticeDocument, adminId: Id, session: ClientSession) => {
  const current = await Practice.findOne({ isFeatured: true, _id: { $ne: p._id } }).session(session);
  if (!current) return { replaced: null, entries: [] as TAuditEntry[] };

  current.isFeatured = false;
  current.updatedBy = new Types.ObjectId(String(adminId));
  await current.save({ session });
  return {
    replaced: { id: current._id.toString(), title: current.title },
    entries: [
      {
        entityType: 'practice',
        entityId: current._id,
        action: AUDIT_ACTION.UNFEATURED,
        entityName: current.title,
        changes: { isFeatured: { from: true, to: false }, replacedBy: p._id.toString() },
      },
    ] as TAuditEntry[],
  };
};

const markPublished = (p: PracticeDocument) => {
  p.status = PRACTICE_STATUS.PUBLISHED;
  // First publish only; republishing keeps the original date.
  if (!p.publishedAt) p.publishedAt = new Date();
};

// Returns the category's name (for the moved_category audit entry).
const ensureCategory = async (categoryId: string, session: ClientSession) => {
  const category = await Category.findById(categoryId).select('name').session(session).lean();
  if (!category) throw badRequest('Category not found');
  return category.name;
};

// ---- reads -------------------------------------------------------------------

const list = async (query: {
  type?: PracticeType;
  search?: string;
  categoryId?: string;
  status?: StatusFilter;
  page?: number | string;
}) => {
  const type = query.type ?? PRACTICE_TYPE.MEDITATION;
  const page = Math.max(1, Number(query.page) || 1);

  const filter: Record<string, unknown> = { type, deletedAt: null };
  if (query.status && query.status !== 'all') filter.status = query.status;
  if (type === PRACTICE_TYPE.MEDITATION && query.categoryId) filter['meditation.categoryId'] = query.categoryId;
  if (query.search?.trim()) {
    const regex = { $regex: escapeRegex(query.search.trim()), $options: 'i' };
    filter.$or =
      type === PRACTICE_TYPE.MEDITATION
        ? [{ title: regex }, { 'meditation.narratorName': regex }]
        : [{ title: regex }, { 'breathing.subtitle': regex }];
  }

  const live = { deletedAt: null };
  const [practices, total, meditations, breathing, published] = await Promise.all([
    Practice.find(filter)
      .sort({ updatedAt: -1, _id: -1 })
      .skip((page - 1) * STUDIO_PAGE_SIZE)
      .limit(STUDIO_PAGE_SIZE)
      .lean<PracticeDoc[]>(),
    Practice.countDocuments(filter),
    Practice.countDocuments({ ...live, type: PRACTICE_TYPE.MEDITATION }),
    Practice.countDocuments({ ...live, type: PRACTICE_TYPE.BREATHING }),
    Practice.countDocuments({ ...live, status: PRACTICE_STATUS.PUBLISHED }),
  ]);

  const categories = await categoryMap(practices.map((p) => p.meditation?.categoryId));
  return {
    meta: { page, limit: STUDIO_PAGE_SIZE, total, totalPage: Math.ceil(total / STUDIO_PAGE_SIZE) },
    data: {
      // Header ("24 meditations · 3 breathing exercises · 21 published") and tab counts
      counts: { meditations, breathing, published },
      practices: practices.map((p) => toStudioRow(p, categories)),
    },
  };
};

const getDetail = async (id: Id) => {
  const p = await Practice.findOne({ _id: id, deletedAt: null }).lean<PracticeDoc>();
  if (!p) throw notFound();
  const categories = await categoryMap([p.meditation?.categoryId]);
  // The admin previews audio whatever their subscription: 15-minute URL.
  return toStudioDetail(p, categories, await toSignedMediaUrl(p.meditation?.audioUrl));
};

// ---- create / update -----------------------------------------------------------

type CreateInput =
  | ({ type: 'meditation'; categoryId: string; narratorName?: string; style?: 'guided' | 'unguided' } & CommonInput)
  | ({
      type: 'breathing';
      subtitle?: string;
      inhaleSec: number;
      holdInSec?: number;
      exhaleSec: number;
      holdOutSec?: number;
    } & CommonInput);
type CommonInput = {
  title: string;
  description?: string;
  status?: 'draft' | 'published';
  isFeatured?: boolean;
  isRecommended?: boolean;
};

const create = async (adminId: string, input: CreateInput) => {
  const result = await mongoose.connection.transaction(async (session) => {
    const p = new Practice({
      type: input.type,
      title: input.title,
      description: input.description ?? '',
      isRecommended: Boolean(input.isRecommended),
      createdBy: adminId,
      updatedBy: adminId,
      ...(input.type === PRACTICE_TYPE.MEDITATION
        ? { meditation: { categoryId: input.categoryId, narratorName: input.narratorName, style: input.style ?? 'guided' } }
        : {
            breathing: {
              subtitle: input.subtitle,
              inhaleSec: input.inhaleSec,
              holdInSec: input.holdInSec ?? 0,
              exhaleSec: input.exhaleSec,
              holdOutSec: input.holdOutSec ?? 0,
            },
          }),
    });
    if (input.type === PRACTICE_TYPE.MEDITATION) await ensureCategory(input.categoryId, session);

    if (input.status === PRACTICE_STATUS.PUBLISHED) {
      const blocker = publishBlocker(p);
      if (blocker) throw badRequest(BLOCKER_MESSAGES[blocker]!);
      markPublished(p);
    }

    let swap = { replaced: null as { id: string; title: string } | null, entries: [] as TAuditEntry[] };
    if (input.isFeatured) {
      swap = await takeFeatured(p, adminId, session);
      p.isFeatured = true;
    }
    await p.save({ session });

    const after = snapshot(p);
    const entries: TAuditEntry[] = [
      { entityType: 'practice', entityId: p._id, action: AUDIT_ACTION.CREATED, entityName: p.title, changes: { after } },
      ...auditEntries(p._id, { ...after, status: PRACTICE_STATUS.DRAFT, isFeatured: false, isRecommended: false }, after).filter(
        (e) => e.action !== AUDIT_ACTION.EDITED && e.action !== AUDIT_ACTION.DESCRIPTION_EDITED && e.action !== AUDIT_ACTION.MOVED_CATEGORY,
      ),
      ...swap.entries,
    ];
    await auditLogService.record(adminId, entries, session);
    return { id: p._id, replaced: swap.replaced };
  });

  return { practice: await getDetail(result.id), replacedFeatured: result.replaced };
};

type UpdateInput = Partial<CommonInput> & {
  categoryId?: string;
  narratorName?: string;
  style?: 'guided' | 'unguided';
  subtitle?: string;
  inhaleSec?: number;
  holdInSec?: number;
  exhaleSec?: number;
  holdOutSec?: number;
};

const MEDITATION_ONLY = ['categoryId', 'narratorName', 'style'] as const;
const BREATHING_ONLY = ['subtitle', 'inhaleSec', 'holdInSec', 'exhaleSec', 'holdOutSec'] as const;

const update = async (adminId: string, id: string, input: UpdateInput) => {
  const result = await mongoose.connection.transaction(async (session) => {
    const p = await findLive(id, session);
    if (!p) throw notFound();

    const isMeditation = p.type === PRACTICE_TYPE.MEDITATION;
    const foreign = (isMeditation ? BREATHING_ONLY : MEDITATION_ONLY).filter((f) => input[f] !== undefined);
    if (foreign.length) {
      throw badRequest(`${foreign.join(', ')} cannot be set on a ${isMeditation ? 'meditation' : 'breathing exercise'}`);
    }

    const before = snapshot(p);
    let toCategoryName: string | undefined;

    if (input.title !== undefined) p.title = input.title;
    if (input.description !== undefined) p.description = input.description;
    if (input.isRecommended !== undefined) p.isRecommended = input.isRecommended;

    if (isMeditation && p.meditation) {
      if (input.categoryId !== undefined && input.categoryId !== before.categoryId) {
        toCategoryName = await ensureCategory(input.categoryId, session);
        p.meditation.categoryId = new Types.ObjectId(input.categoryId);
      }
      if (input.narratorName !== undefined) p.meditation.narratorName = input.narratorName;
      if (input.style !== undefined) p.meditation.style = input.style;
    } else if (p.breathing) {
      for (const field of BREATHING_ONLY) {
        if (input[field] !== undefined) (p.breathing as unknown as Record<string, unknown>)[field] = input[field];
      }
    }

    if (input.status === PRACTICE_STATUS.PUBLISHED && p.status !== PRACTICE_STATUS.PUBLISHED) {
      const blocker = publishBlocker(p);
      if (blocker) throw badRequest(BLOCKER_MESSAGES[blocker]!);
      markPublished(p);
    } else if (input.status === PRACTICE_STATUS.DRAFT) {
      p.status = PRACTICE_STATUS.DRAFT; // unpublishing is always allowed
    }

    let swap = { replaced: null as { id: string; title: string } | null, entries: [] as TAuditEntry[] };
    if (input.isFeatured === true && !p.isFeatured) {
      swap = await takeFeatured(p, adminId, session);
      p.isFeatured = true;
    } else if (input.isFeatured === false) {
      p.isFeatured = false;
    }

    p.updatedBy = new Types.ObjectId(adminId);
    await p.save({ session });

    const entries = auditEntries(p._id, before, snapshot(p)).map((e) =>
      // Same as C8's entries: the target's name, so the log reads "moved it to …".
      e.action === AUDIT_ACTION.MOVED_CATEGORY && toCategoryName ? { ...e, changes: { ...e.changes, toCategoryName } } : e,
    );
    await auditLogService.record(adminId, [...swap.entries, ...entries], session);
    return { replaced: swap.replaced };
  });

  return { practice: await getDetail(id), replacedFeatured: result.replaced };
};

// ---- delete / bulk ------------------------------------------------------------

// Soft delete: favorites and history keep pointing at it; it leaves every
// list and loses its placement.
const softDelete = (p: PracticeDocument, adminId: Id): TAuditEntry => {
  const changes = {
    deletedAt: { from: null, to: new Date() },
    ...(p.isFeatured && { isFeatured: { from: true, to: false } }),
    ...(p.isRecommended && { isRecommended: { from: true, to: false } }),
  };
  p.deletedAt = changes.deletedAt.to;
  p.isFeatured = false;
  p.isRecommended = false;
  p.updatedBy = new Types.ObjectId(String(adminId));
  return { entityType: 'practice', entityId: p._id, action: AUDIT_ACTION.DELETED, entityName: p.title, changes };
};

const remove = async (adminId: string, id: string) => {
  await mongoose.connection.transaction(async (session) => {
    const p = await findLive(id, session);
    if (!p) throw notFound();
    const entry = softDelete(p, adminId);
    await p.save({ session });
    await auditLogService.record(adminId, entry, session);
  });
};

// Publish / unpublish / delete the selected rows. Rows that can't take the
// action are reported in `skipped` instead of failing the whole request.
const bulk = async (adminId: string, action: BulkAction, ids: string[]) => {
  const unique = [...new Set(ids)];

  return mongoose.connection.transaction(async (session) => {
    const updated: string[] = [];
    const skipped: { id: string; reason: SkipReason }[] = [];
    const entries: TAuditEntry[] = [];

    for (const id of unique) {
      const p = await findLive(id, session);
      if (!p) {
        skipped.push({ id, reason: SKIP_REASONS.NOT_FOUND });
        continue;
      }

      if (action === 'publish') {
        if (p.status === PRACTICE_STATUS.PUBLISHED) {
          skipped.push({ id, reason: SKIP_REASONS.ALREADY_PUBLISHED });
          continue;
        }
        const blocker = publishBlocker(p);
        if (blocker) {
          skipped.push({ id, reason: blocker });
          continue;
        }
        markPublished(p);
        entries.push({ entityType: 'practice', entityId: p._id, action: AUDIT_ACTION.PUBLISHED, entityName: p.title, changes: { status: { from: PRACTICE_STATUS.DRAFT, to: PRACTICE_STATUS.PUBLISHED } } });
      } else if (action === 'unpublish') {
        if (p.status === PRACTICE_STATUS.DRAFT) {
          skipped.push({ id, reason: SKIP_REASONS.ALREADY_DRAFT });
          continue;
        }
        p.status = PRACTICE_STATUS.DRAFT;
        entries.push({ entityType: 'practice', entityId: p._id, action: AUDIT_ACTION.UNPUBLISHED, entityName: p.title, changes: { status: { from: PRACTICE_STATUS.PUBLISHED, to: PRACTICE_STATUS.DRAFT } } });
      } else {
        entries.push(softDelete(p, adminId));
      }

      p.updatedBy = new Types.ObjectId(adminId);
      await p.save({ session });
      updated.push(id);
    }

    await auditLogService.record(adminId, entries, session);
    return { action, updated, skipped };
  });
};

// ---- files ----------------------------------------------------------------------

// Save the new file, point the practice at it (with its audit entry) in a
// transaction, then delete the old file. If the DB step fails, the new file
// is removed instead, so storage never holds an unreferenced object.
const replaceFile = async (
  adminId: string,
  id: string,
  type: PracticeType,
  store: () => Promise<string>,
  apply: (p: PracticeDocument, key: string) => { old: string | undefined; entry: TAuditEntry },
) => {
  const existing = await findLive(id);
  if (!existing) throw notFound();
  if (existing.type !== type) {
    throw badRequest(type === PRACTICE_TYPE.MEDITATION ? 'Only meditations have audio and a cover' : 'Only breathing exercises have an icon');
  }

  const key = await store();
  let old: string | undefined;
  try {
    await mongoose.connection.transaction(async (session) => {
      const p = await findLive(id, session);
      if (!p) throw notFound();
      const applied = apply(p, key);
      old = applied.old;
      p.updatedBy = new Types.ObjectId(adminId);
      await p.save({ session });
      await auditLogService.record(adminId, { ...applied.entry, entityName: p.title }, session);
    });
  } catch (err) {
    await deleteMedia(key);
    throw err;
  }

  if (old && old !== key) await deleteMedia(old);
  return getDetail(id);
};

const replaceAudio = async (
  adminId: string,
  id: string,
  file: { path: string; originalname?: string; size: number } | undefined,
) => {
  if (!file) throw badRequest('An audio file is required');
  try {
    let info: Awaited<ReturnType<typeof probeAudio>>;
    try {
      info = await probeAudio(file.path);
    } catch (err) {
      if (err instanceof InvalidAudioError) throw badRequest(err.message);
      throw err;
    }

    return await replaceFile(
      adminId,
      id,
      PRACTICE_TYPE.MEDITATION,
      () => saveMediaFile(MEDIA_FOLDERS.audio, info.type, file.path, info.contentType),
      (p, key) => {
        const m = p.meditation!;
        const before = { fileName: m.audioFileName ?? null, durationSeconds: m.durationSeconds ?? null, codec: m.audioCodec ?? null, bitrateKbps: m.audioBitrateKbps ?? null, sizeBytes: m.audioSizeBytes ?? null };
        const old = m.audioUrl;
        m.audioUrl = key;
        m.audioFileName = displayFileName(file.originalname, `audio.${info.type}`);
        m.audioSizeBytes = file.size;
        m.audioCodec = info.codec;
        m.audioBitrateKbps = info.bitrateKbps ?? undefined;
        m.durationSeconds = info.durationSeconds;
        const after = { fileName: m.audioFileName, durationSeconds: m.durationSeconds, codec: m.audioCodec, bitrateKbps: m.audioBitrateKbps ?? null, sizeBytes: m.audioSizeBytes };
        return {
          old,
          entry: {
            entityType: 'practice',
            entityId: p._id,
            action: AUDIT_ACTION.AUDIO_UPLOADED,
            changes: diff(before, after, Object.keys(after)),
          },
        };
      },
    );
  } finally {
    // diskUpload also removes it when the response ends; do it right away.
    await fs.rm(file.path, { force: true });
  }
};

const imageError = (err: unknown) => (err instanceof InvalidImageError ? badRequest(err.message) : err);

const replaceCover = async (adminId: string, id: string, buffer?: Buffer) => {
  if (!buffer?.length) throw badRequest('A cover image is required');
  const processed = await processCover(buffer).catch((err) => {
    throw imageError(err);
  });
  return replaceFile(
    adminId,
    id,
    PRACTICE_TYPE.MEDITATION,
    () => saveMedia(MEDIA_FOLDERS.covers, processed.extension, processed.body, processed.contentType),
    (p, key) => {
      const old = p.imageUrl || undefined;
      p.imageUrl = key;
      return {
        old,
        entry: { entityType: 'practice', entityId: p._id, action: AUDIT_ACTION.COVER_REPLACED, changes: { coverUrl: { from: old ?? null, to: key } } },
      };
    },
  );
};

const replaceIcon = async (adminId: string, id: string, file?: { buffer: Buffer; originalname?: string }) => {
  if (!file?.buffer?.length) throw badRequest('An icon file is required');
  const processed = await processIcon(file.buffer).catch((err) => {
    throw imageError(err);
  });
  const info = iconInfoOf(processed, displayFileName(file.originalname, `icon.${processed.extension}`));
  return replaceFile(
    adminId,
    id,
    PRACTICE_TYPE.BREATHING,
    () => saveMedia(MEDIA_FOLDERS.breathingIcons, processed.extension, processed.body, processed.contentType),
    (p, key) => {
      const old = p.imageUrl || undefined;
      const oldName = p.breathing?.iconFileName ?? null;
      p.imageUrl = key;
      Object.assign(p.breathing!, info);
      return {
        old,
        entry: {
          entityType: 'practice',
          entityId: p._id,
          action: AUDIT_ACTION.ICON_REPLACED,
          changes: { iconUrl: { from: old ?? null, to: key }, iconFileName: { from: oldName, to: info.iconFileName } },
        },
      };
    },
  );
};

export const studioPracticeService = {
  list,
  getDetail,
  create,
  update,
  remove,
  bulk,
  replaceAudio,
  replaceCover,
  replaceIcon,
};
