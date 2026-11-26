// For putting user input into a RegExp / Mongo $regex literally.
export const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
