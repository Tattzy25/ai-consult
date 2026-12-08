export type Raw = any;

export interface LabelValue {
  label: string;
  display: string;
  raw: Raw;
}

export interface OptionValue {
  label: string;
  available: boolean | null;
  priceLabel: string | null;
  media: string | null;
  raw: Raw;
}

export interface OptionGroup {
  id: string;
  label: string;
  values: OptionValue[];
  raw: Raw;
}

export interface Variant {
  id: string;
  label: string;
  options: Record<string, string>;
  priceLabel: string | null;
  availability: string | null;
  media: string[];
  raw: Raw;
}

export interface Product {
  id: string;
  raw: Raw;
  title: string;
  seller: string | null;
  priceLabel: string | null;
  compareLabel: string | null;
  media: string[];
  description: string | null;
  rating: number | null;
  reviews: number | null;
  badge: string | null;
  availability: string | null;
  deliveryLabel: string | null;
  url: string | null;
  options: OptionGroup[];
  variants: Variant[];
}

export interface CartLine {
  id: string;
  raw: Raw;
  title: string;
  media: string | null;
  qty: number | null;
  optionsLabel: string | null;
  priceLabel: string | null;
}

export interface CartState {
  raw: Raw;
  mode: 'iframe' | 'external' | 'inline' | 'unknown';
  url: string | null;
  lines: CartLine[];
  totals: LabelValue[];
  messages: string[];
  recommendations: Product[];
}

export interface CheckoutState {
  raw: Raw;
  mode: 'iframe' | 'external' | 'inline' | 'unknown';
  url: string | null;
  messages: string[];
  progress: string[];
  buyerActions: { label: string; raw: Raw }[];
}

export interface OrderState {
  raw: Raw;
  id: string | null;
  message: string | null;
  details: LabelValue[];
}

export type Stage =
  | 'idle'
  | 'discovery'
  | 'detail'
  | 'options'
  | 'cart'
  | 'checkout'
  | 'complete';

export type View =
  | 'discovery' | 'detail' | 'cart'
  | 'checkout' | 'complete' | 'message' | 'unknown';

export interface RoutedResult {
  view: View;
  products: Product[];
  product: Product | null;
  cart: CartState | null;
  checkout: CheckoutState | null;
  order: OrderState | null;
  messages: string[];
  pagination: { page: number | null; pages: number | null; hasNext: boolean | null; cursor: string | null };
  raw: Raw;
}

export type CommerceIntent =
  | { type: 'select_product';   raw: Raw }
  | { type: 'open_cart' }
  | { type: 'checkout_action';  actionRaw: Raw }
  | { type: 'continue_browsing' }
  | { type: 'close' };

export interface CommerceSnapshot {
  stage: Stage;
  minimized: boolean;
  resultCount: number;
  page: number;
  pages: number;
  visibleProducts: { position: number; id: string; title: string; seller: string | null; priceLabel: string | null }[];
  activeProduct: { id: string; title: string; seller: string | null; priceLabel: string | null } | null;
  selectedOptions: Record<string, string>;
  selectedVariant: { id: string; label: string } | null;
  cart: { mode: CartState['mode']; url: string | null; lines: number; units: number; totals: LabelValue[]; messages: string[] } | null;
  checkout: { mode: CheckoutState['mode']; url: string | null } | null;
  order: { id: string | null; message: string | null } | null;
  lastRaw: Raw;
}

export interface LiveCommerceHandle {
  ingest: (raw: Raw, hint?: { view?: View }) => RoutedResult;
  act: (intent: CommerceIntent) => void;
  snapshot: () => CommerceSnapshot;
  reset: () => void;
}