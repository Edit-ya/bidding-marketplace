import { z } from 'zod';

// Request bodies and query strings, validated before any controller logic runs.

/** The largest Postgres `int`: ids, prices and amounts above it would make the query fail with a 500. */
export const MAX_INT = 2_147_483_647;
const intId = z.coerce.number().int().positive().max(MAX_INT);

export const signupSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80),
  email: z.email('Enter a valid email').max(200),
  password: z.string().min(8, 'At least 8 characters').max(200),
});

export const loginSchema = z.object({
  email: z.string().trim().min(1, 'Email is required'),
  password: z.string().min(1, 'Password is required'),
});

export const productQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  category: z.string().trim().max(60).optional(),
  type: z.enum(['all', 'fixed', 'auction']).optional(),
  sort: z.enum(['relevance', 'newest', 'price_asc', 'price_desc', 'ending_soon']).optional(),
  minPrice: z.coerce.number().int().min(0).max(MAX_INT).optional(),
  maxPrice: z.coerce.number().int().min(0).max(MAX_INT).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
  ids: z
    .string()
    .regex(/^\d{1,9}(,\d{1,9})*$/) // at most 9 digits each, so always within MAX_INT
    .transform((s) => s.split(',').map(Number))
    .optional(),
});

export const bidSchema = z.object({
  amount: z.coerce.number().int('Bids are in whole rupees').positive('Enter an amount'),
});

export const maxBidSchema = z.object({
  maxAmount: z.coerce.number().int('Bids are in whole rupees').positive('Enter an amount'),
});

export const cartAddSchema = z.object({
  productId: intId,
  qty: z.coerce.number().int().min(1).max(99).default(1),
});

export const cartSetSchema = z.object({
  qty: z.coerce.number().int().min(0).max(99),
});

export const paySchema = z.object({
  name: z.string().trim().min(1, 'Name on card is required'),
  cardNumber: z.string().trim().min(1, 'Card number is required'),
  expiry: z.string().trim().regex(/^\d{2}\/\d{2}$/, 'Use MM/YY'),
  cvc: z.string().trim().regex(/^\d{3,4}$/, '3 or 4 digits'),
});

export const smartSearchSchema = z.object({
  query: z.string().trim().min(1, 'Type something to search').max(300),
});

const money = z.coerce.number().int('Whole rupees only').positive('Must be more than 0').max(MAX_INT, 'Too large');

export const productInputSchema = z
  .object({
    title: z.string().trim().min(3, 'At least 3 characters').max(120),
    description: z.string().trim().max(4000).default(''),
    categoryId: z.coerce.number().int().positive('Pick a category').max(MAX_INT),
    listingType: z.enum(['fixed', 'auction']),
    price: money.nullish(),
    stock: z.coerce.number().int().min(0, "Stock can't be negative").max(100000).default(1),
    images: z.array(z.string().trim().max(500)).max(10).default([]),
    specs: z.record(z.string(), z.string().max(500)).default({}),
    tags: z.array(z.string().trim().toLowerCase().min(1).max(40)).max(20).default([]),
    auction: z
      .object({
        startingPrice: money,
        reservePrice: money.nullish(),
        minIncrement: money,
        buyNowPrice: money.nullish(),
        startAt: z.coerce.date(),
        endAt: z.coerce.date(),
      })
      .nullish(),
  })
  .superRefine((p, ctx) => {
    const issue = (path: string[], message: string) => ctx.addIssue({ code: 'custom', path, message });
    if (p.listingType === 'fixed' && p.price == null) issue(['price'], 'Price is required for a fixed-price item');
    if (p.listingType === 'auction') {
      const a = p.auction;
      if (!a) return issue(['auction'], 'Auction settings are required');
      if (a.endAt <= a.startAt) issue(['auction', 'endAt'], 'End must be after start');
      if (a.reservePrice != null && a.reservePrice < a.startingPrice)
        issue(['auction', 'reservePrice'], 'Reserve must be at least the starting price');
      if (a.buyNowPrice != null && a.buyNowPrice <= a.startingPrice)
        issue(['auction', 'buyNowPrice'], 'Buy-Now must be above the starting price');
      if (a.buyNowPrice != null && a.reservePrice != null && a.buyNowPrice < a.reservePrice)
        issue(['auction', 'buyNowPrice'], 'Buy-Now must be at least the reserve');
    }
  });

export type ProductInput = z.infer<typeof productInputSchema>;
