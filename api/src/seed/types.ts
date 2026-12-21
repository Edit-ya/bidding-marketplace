// Shape of the demo data in ./data.ts. Times are relative to the moment the seed runs,
// so a fresh seed always has auctions ending in the next few minutes.

export type CategorySlug = 'electronics' | 'furniture' | 'fashion' | 'books' | 'sports' | 'collectibles';

export type SeedBidder = 'buyer1' | 'buyer2' | 'buyer3';

export interface SeedBid {
  bidder: SeedBidder;
  amount: number; // whole rupees
  minutesAgo: number; // when the bid was placed, relative to seed time
}

export type SeedListing =
  | { type: 'fixed'; price: number; stock: number }
  | {
      type: 'auction';
      startingPrice: number;
      reservePrice: number | null;
      minIncrement: number;
      buyNowPrice: number | null;
      /** minutes from seed time; negative = already started */
      startsInMinutes: number;
      /** minutes from seed time */
      endsInMinutes: number;
      /** oldest first; amounts must rise by at least minIncrement, the first >= startingPrice */
      bids: SeedBid[];
    };

export interface SeedProduct {
  /** unique kebab-case id; images are /images/<key>.svg and /images/<key>-2.svg */
  key: string;
  title: string;
  category: CategorySlug;
  /** 2-4 sentences, plain text */
  description: string;
  /** 4-8 entries, e.g. { Material: 'Oak', Weight: '12 kg' } */
  specs: Record<string, string>;
  /** 3-6 lowercase tags */
  tags: string[];
  listing: SeedListing;
  /** days since it was listed, for "newest" sorting */
  listedDaysAgo: number;
}

export interface SeedCategory {
  slug: CategorySlug;
  name: string;
}
