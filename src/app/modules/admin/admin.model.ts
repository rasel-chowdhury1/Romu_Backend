import bcrypt from 'bcrypt';
import { model, Schema } from 'mongoose';
import config from '../../config';
import { AdminModel, TAdmin } from './admin.interface';
import { ADMIN_ROLE } from './admin.constants';

const adminSchema = new Schema<TAdmin, AdminModel>(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: { type: String, required: true, lowercase: true, trim: true },
    // bcrypt hash; the 8-character minimum is checked in Zod before hashing.
    password: { type: String, required: true, select: false },
    role: {
      type: String,
      enum: Object.values(ADMIN_ROLE),
      default: ADMIN_ROLE.EDITOR,
    },
    isActive: { type: Boolean, default: true },
    lastLoginAt: { type: Date, default: null },
    lastLoginIp: { type: String, default: null },
    lastLoginCity: { type: String, default: null },
  },
  { collection: 'admins', timestamps: true },
);

adminSchema.index({ email: 1 }, { unique: true });

adminSchema.pre('save', async function (next) {
  if (this.isModified('password') && this.password) {
    this.password = await bcrypt.hash(this.password, Number(config.bcrypt_salt_rounds));
  }
  next();
});

adminSchema.methods.toJSON = function () {
  const admin = this.toObject();
  delete admin.password;
  return admin;
};

adminSchema.statics.isPasswordMatched = async function (
  plainTextPassword: string,
  hashedPassword: string,
) {
  return await bcrypt.compare(plainTextPassword, hashedPassword);
};

export const Admin = model<TAdmin, AdminModel>('Admin', adminSchema);
