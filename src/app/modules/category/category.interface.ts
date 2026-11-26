export interface TCategory {
  name: string;
  description: string;
  slug: string;
  iconUrl: string;
  iconFileName?: string | null;
  iconSizeBytes?: number | null;
  iconWidth?: number | null;
  iconHeight?: number | null;
  color?: string;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}
