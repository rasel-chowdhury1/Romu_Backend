import { Model } from 'mongoose';
import { UserRole } from './user.constants';

export interface TUserCreate {
  name?: string;
  email: string;
  password: string;
  profileImage?: string;
  role: UserRole;
  phone?: string;
  status: 'active' | 'blocked';
  isDeleted: boolean;
}

export interface TUser extends TUserCreate {
  _id: string;
}

export interface UserModel extends Model<TUser> {
  isUserExist(email: string): Promise<TUser>;

  isUserActive(email: string): Promise<TUser>;

  IsUserExistById(id: string): Promise<TUser>;

  isPasswordMatched(
    plainTextPassword: string,
    hashedPassword: string,
  ): Promise<boolean>;
}
