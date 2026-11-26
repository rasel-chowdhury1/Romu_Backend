import httpStatus from 'http-status';
import { Types } from 'mongoose';
import AppError from '../../error/AppError';
import { Practice } from '../practice/practice.model';
import { Category } from '../category/category.model';
import { PracticeType, PUBLISHED_FILTER } from '../practice/practice.constants';
import { CategoryDoc, PracticeDoc, toPracticeCard } from '../practice/practice.serializer';
import { Favorite } from './favorite.model';

type Id = Types.ObjectId | string;
const DUPLICATE_KEY = 11000;

// PUT: idempotent. Only published practices can be saved.
const addFavorite = async (userId: Id, practiceId: string) => {
  const practice = Types.ObjectId.isValid(practiceId)
    ? await Practice.exists({ _id: practiceId, ...PUBLISHED_FILTER })
    : null;
  if (!practice) throw new AppError(httpStatus.NOT_FOUND, 'Practice not found');

  try {
    await Favorite.updateOne(
      { userId, practiceId },
      { $setOnInsert: { userId, practiceId } },
      { upsert: true },
    );
  } catch (err) {
    // A parallel PUT inserted it first: still saved.
    if ((err as { code?: number }).code !== DUPLICATE_KEY) throw err;
  }
  return { practiceId, isFavorite: true };
};

// DELETE: idempotent, works even if the practice is gone.
const removeFavorite = async (userId: Id, practiceId: string) => {
  await Favorite.deleteOne({ userId, practiceId });
  return { practiceId, isFavorite: false };
};

// Favorites tab: newest saved first. Practices that are no longer published
// (draft or deleted) are hidden, and not counted.
const listFavorites = async (userId: Id, type?: PracticeType) => {
  const favorites = await Favorite.find({ userId }).sort({ createdAt: -1, _id: -1 }).lean();

  const [practices, categories] = await Promise.all([
    Practice.find({ _id: { $in: favorites.map((f) => f.practiceId) }, ...PUBLISHED_FILTER }).lean<PracticeDoc[]>(),
    Category.find().lean() as Promise<CategoryDoc[]>,
  ]);
  const byId = new Map(practices.map((p) => [p._id.toString(), p]));
  const categoryMap = new Map(categories.map((c) => [c._id.toString(), c]));

  const visible = favorites
    .map((f) => byId.get(f.practiceId.toString()))
    .filter((p): p is PracticeDoc => Boolean(p));

  return {
    counts: {
      all: visible.length,
      meditation: visible.filter((p) => p.type === 'meditation').length,
      breathing: visible.filter((p) => p.type === 'breathing').length,
    },
    practices: visible
      .filter((p) => !type || p.type === type)
      .map((p) => toPracticeCard(p, categoryMap)),
  };
};

export const favoriteService = {
  addFavorite,
  removeFavorite,
  listFavorites,
};
