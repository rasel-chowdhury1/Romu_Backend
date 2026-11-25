export interface TCategory {
  name: string;
  description: string;
  slug: string;
  iconUrl: string;
  color?: string;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}
