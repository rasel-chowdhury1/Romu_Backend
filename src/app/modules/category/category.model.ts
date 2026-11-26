import { model, Schema } from 'mongoose';
import { TCategory } from './category.interface';
import {
  CATEGORY_DESCRIPTION_MAX,
  CATEGORY_NAME_MAX,
  HEX_COLOR_REGEX,
} from './category.constants';

const categorySchema = new Schema<TCategory>(
  {
    name: { type: String, required: true, trim: true, maxlength: CATEGORY_NAME_MAX },
    description: {
      type: String,
      default: '',
      trim: true,
      maxlength: CATEGORY_DESCRIPTION_MAX,
    },
    // Auto from name, e.g. "for-sleep"
    slug: { type: String, required: true, lowercase: true, trim: true },
    iconUrl: { type: String, default: '' },
    // Icon file info for the Studio
    iconFileName: { type: String, default: null },
    iconSizeBytes: { type: Number, default: null, min: 0 },
    iconWidth: { type: Number, default: null, min: 0 },
    iconHeight: { type: Number, default: null, min: 0 },
    // Tile icon background
    color: { type: String, match: HEX_COLOR_REGEX },
    sortOrder: { type: Number, default: 0 },
  },
  { collection: 'categories', timestamps: true },
);

categorySchema.index({ slug: 1 }, { unique: true });
categorySchema.index({ sortOrder: 1 });

export const Category = model<TCategory>('Category', categorySchema);
