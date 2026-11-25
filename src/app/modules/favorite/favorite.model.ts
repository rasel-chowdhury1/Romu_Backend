import { model, Schema } from 'mongoose';
import { TFavorite } from './favorite.interface';

const favoriteSchema = new Schema<TFavorite>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    practiceId: { type: Schema.Types.ObjectId, ref: 'Practice', required: true },
  },
  { collection: 'favorites', timestamps: { createdAt: true, updatedAt: false } },
);

// A user can save a practice once.
favoriteSchema.index({ userId: 1, practiceId: 1 }, { unique: true });
// Favorites tab order
favoriteSchema.index({ userId: 1, createdAt: -1 });

export const Favorite = model<TFavorite>('Favorite', favoriteSchema);
