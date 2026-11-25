import { Types } from 'mongoose';

export interface TFavorite {
  userId: Types.ObjectId;
  practiceId: Types.ObjectId;
  createdAt: Date;
}
