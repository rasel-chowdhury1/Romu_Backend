import httpStatus from 'http-status';
import { FilterQuery, Types } from 'mongoose';
import AppError from '../../error/AppError';
import { Category } from '../category/category.model';
import { Practice } from '../practice/practice.model';
import { Favorite } from '../favorite/favorite.model';
import { User } from '../user/user.model';
import { TPractice } from '../practice/practice.interface';
import {
  PRACTICE_TYPE,
  PUBLISHED_FILTER,
  SHORT_PRACTICE_MAX_SECONDS,
} from '../practice/practice.constants';
import {
  CategoryDoc,
  CategoryMap,
  PracticeDoc,
  toCategory,
  toPracticeCard,
  toPracticeDetail,
} from '../practice/practice.serializer';
import { DurationFilter } from './appContent.constants';
import { effectiveCurrentStreak } from '../practiceSession/streak';
import { subscriptionService } from '../subscription/subscription.service';
import { toPublicMediaUrl, toSignedMediaUrl } from '../../storage';

const PUBLISHED_MEDITATIONS = { ...PUBLISHED_FILTER, type: PRACTICE_TYPE.MEDITATION };
// Newest first; _id breaks ties between practices published in the same ms.
const NEWEST_FIRST = { publishedAt: -1, _id: -1 } as const;
const MOST_PLAYED = { playCount: -1, publishedAt: -1, _id: -1 } as const;
const HOME_RECOMMENDED_LIMIT = 10;
const LIBRARY_POPULAR_LIMIT = 4;

const notFound = (what = 'Practice') => new AppError(httpStatus.NOT_FOUND, `${what} not found`);

// There are only a handful of categories: load them once per request.
const loadCategoryMap = async (): Promise<CategoryMap> => {
  const categories = (await Category.find().lean()) as CategoryDoc[];
  return new Map(categories.map((c) => [c._id.toString(), c]));
};

const findPractices = (filter: FilterQuery<TPractice>) =>
  Practice.find({ ...filter, ...PUBLISHED_FILTER }).lean<PracticeDoc[]>();

const toCards = (practices: PracticeDoc[], categories: CategoryMap) =>
  practices.map((p) => toPracticeCard(p, categories));

// SPEC §8: a category shows only once it has a published practice.
const visibleCategories = async () => {
  const counts: { _id: Types.ObjectId; count: number }[] = await Practice.aggregate([
    { $match: PUBLISHED_MEDITATIONS },
    { $group: { _id: '$meditation.categoryId', count: { $sum: 1 } } },
  ]);
  const countById = new Map(counts.map((c) => [c._id.toString(), c.count]));

  const categories = (await Category.find({ _id: { $in: counts.map((c) => c._id) } })
    .sort({ sortOrder: 1, name: 1 })
    .lean()) as CategoryDoc[];

  return categories.map((c) => ({
    ...toCategory(c),
    practiceCount: countById.get(c._id.toString()) ?? 0,
  }));
};

// Home: greeting, streak, Today's pick, "How are you feeling?", Recommended.
const getHome = async (userId: string, now = new Date()) => {
  const [user, featured, recommended, categories, categoryMap] = await Promise.all([
    User.findById(userId).select('name stats timezone').lean(),
    Practice.findOne({ ...PUBLISHED_FILTER, isFeatured: true }).lean<PracticeDoc>(),
    findPractices({ isRecommended: true }).sort(NEWEST_FIRST).limit(HOME_RECOMMENDED_LIMIT),
    visibleCategories(),
    loadCategoryMap(),
  ]);

  if (!user) throw notFound('User');

  return {
    firstName: user.name?.trim().split(/\s+/)[0] || null,
    // A streak whose last day is before yesterday is shown as 0.
    stats: { currentStreak: effectiveCurrentStreak(user.stats, user.timezone, now) },
    todaysPick: featured ? toPracticeCard(featured, categoryMap) : null,
    categories,
    recommended: toCards(recommended, categoryMap),
  };
};

// Library: category tiles + top Popular Practices (meditations, as in the
// design; breathwork has its own tab).
const getLibrary = async () => {
  const [categories, popular, categoryMap] = await Promise.all([
    visibleCategories(),
    findPractices({ type: PRACTICE_TYPE.MEDITATION }).sort(MOST_PLAYED).limit(LIBRARY_POPULAR_LIMIT),
    loadCategoryMap(),
  ]);

  return { categories, popular: toCards(popular, categoryMap) };
};

// "See all" for Popular Practices
const getPopular = async ({ page, limit }: { page: number; limit: number }) => {
  const [total, practices, categoryMap] = await Promise.all([
    Practice.countDocuments(PUBLISHED_MEDITATIONS),
    findPractices({ type: PRACTICE_TYPE.MEDITATION })
      .sort(MOST_PLAYED)
      .skip((page - 1) * limit)
      .limit(limit),
    loadCategoryMap(),
  ]);

  return {
    meta: { page, limit, total, totalPage: Math.ceil(total / limit) },
    practices: toCards(practices, categoryMap),
  };
};

const DURATION_FILTERS: Record<DurationFilter, FilterQuery<TPractice>> = {
  under10: { 'meditation.durationSeconds': { $lt: SHORT_PRACTICE_MAX_SECONDS } },
  over10: { 'meditation.durationSeconds': { $gte: SHORT_PRACTICE_MAX_SECONDS } },
};

// Category list with the All / Under 10 min / 10 min + chips.
const getCategoryPractices = async (slug: string, duration?: DurationFilter) => {
  const category = (await Category.findOne({ slug: slug.toLowerCase() }).lean()) as CategoryDoc | null;
  if (!category) throw notFound('Category');

  const inCategory = { ...PUBLISHED_MEDITATIONS, 'meditation.categoryId': category._id };

  const [all, under10, over10, practices] = await Promise.all([
    Practice.countDocuments(inCategory),
    Practice.countDocuments({ ...inCategory, ...DURATION_FILTERS.under10 }),
    Practice.countDocuments({ ...inCategory, ...DURATION_FILTERS.over10 }),
    Practice.find({ ...inCategory, ...(duration && DURATION_FILTERS[duration]) })
      .sort(NEWEST_FIRST)
      .lean<PracticeDoc[]>(),
  ]);

  // Hidden in the app until it has a published practice.
  if (all === 0) throw notFound('Category');

  const categoryMap: CategoryMap = new Map([[category._id.toString(), category]]);
  return {
    category: toCategory(category),
    counts: { all, under10, over10 },
    practices: toCards(practices, categoryMap),
  };
};

const findPublishedById = async (id: string) => {
  if (!Types.ObjectId.isValid(id)) throw notFound();
  const practice = await Practice.findOne({ _id: id, ...PUBLISHED_FILTER }).lean<PracticeDoc>();
  if (!practice) throw notFound();
  return practice;
};

// Detail for either type; drafts and soft-deleted practices are 404.
const getPracticeDetail = async (id: string, userId: string) => {
  const practice = await findPublishedById(id);
  const [categoryMap, favorite, audioUrl] = await Promise.all([
    loadCategoryMap(),
    Favorite.exists({ userId, practiceId: practice._id }),
    // Presigned per request, valid 15 min. This route is behind requirePremium.
    toSignedMediaUrl(practice.meditation?.audioUrl),
  ]);

  return toPracticeDetail(practice, categoryMap, { isFavorite: Boolean(favorite), audioUrl });
};

// Breathwork tab: in the order they were created (no sort field exists).
const getBreathwork = async () => {
  const [practices, categoryMap] = await Promise.all([
    findPractices({ type: PRACTICE_TYPE.BREATHING }).sort({ createdAt: 1, _id: 1 }),
    loadCategoryMap(),
  ]);
  return { practices: toCards(practices, categoryMap) };
};

// Completion screen: the next practice in the same category's list (newest
// first, wrapping round), else a recommended one, else nothing.
const getUpNext = async (id: string) => {
  const current = await findPublishedById(id);
  const categoryMap = await loadCategoryMap();
  const notCurrent = { _id: { $ne: current._id } };

  const categoryId = current.meditation?.categoryId;
  if (categoryId) {
    const inCategory = { ...PUBLISHED_MEDITATIONS, 'meditation.categoryId': categoryId, ...notCurrent };
    const after = current.publishedAt
      ? {
          $or: [
            { publishedAt: { $lt: current.publishedAt } },
            { publishedAt: current.publishedAt, _id: { $lt: current._id } },
          ],
        }
      : {};

    const next =
      (await Practice.findOne({ ...inCategory, ...after }).sort(NEWEST_FIRST).lean<PracticeDoc>()) ??
      (await Practice.findOne(inCategory).sort(NEWEST_FIRST).lean<PracticeDoc>());

    if (next) return { reason: 'category' as const, practice: toPracticeCard(next, categoryMap) };
  }

  const recommended = await Practice.findOne({ ...PUBLISHED_FILTER, isRecommended: true, ...notCurrent })
    .sort(NEWEST_FIRST)
    .lean<PracticeDoc>();

  return recommended
    ? { reason: 'recommended' as const, practice: toPracticeCard(recommended, categoryMap) }
    : { reason: null, practice: null };
};

// Profile screen: identity, stats (with the streak read rule) and plan.
const getProfile = async (userId: string, now = new Date()) => {
  const user = await User.findById(userId)
    .select('name email avatarUrl createdAt stats timezone')
    .lean();
  if (!user) throw notFound('User');

  return {
    name: user.name ?? '',
    email: user.email,
    avatarUrl: toPublicMediaUrl(user.avatarUrl),
    memberSince: user.createdAt,
    stats: {
      currentStreak: effectiveCurrentStreak(user.stats, user.timezone, now),
      bestStreak: user.stats?.bestStreak ?? 0,
      totalSessions: user.stats?.totalSessions ?? 0,
      totalMinutes: Math.round((user.stats?.totalSeconds ?? 0) / 60),
    },
    subscription: await subscriptionService.getActiveSummary(userId),
  };
};

export const appContentService = {
  getHome,
  getProfile,
  getLibrary,
  getPopular,
  getCategoryPractices,
  getPracticeDetail,
  getBreathwork,
  getUpNext,
};
