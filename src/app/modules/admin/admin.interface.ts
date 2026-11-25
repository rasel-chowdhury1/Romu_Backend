import { Model, Types } from 'mongoose';
import { AdminRole } from './admin.constants';

export interface TAdmin {
  _id: Types.ObjectId;
  name: string;
  email: string;
  password: string;
  role: AdminRole;
  isActive: boolean;
  lastLoginAt: Date | null;
  lastLoginIp: string | null;
  lastLoginCity: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface AdminModel extends Model<TAdmin> {
  isPasswordMatched(plainTextPassword: string, hashedPassword: string): Promise<boolean>;
}
