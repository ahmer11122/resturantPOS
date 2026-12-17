/* Photos and running offers for the cashier terminal's product cards.
   Photos are hot-linked demo images (TheMealDB / TheCocktailDB); swap for your own CDN later.
   Items without a photo fall back to their emoji on a warm tile. */

const MEAL = (id: string) => `https://www.themealdb.com/images/media/meals/${id}.jpg/medium`;
const DRINK = (id: string) => `https://www.thecocktaildb.com/images/media/drink/${id}.jpg/medium`;

export const DISH_PHOTO: Record<string, string> = {
  "chk-karahi": MEAL("wyxwsp1486979827"),
  "mtn-karahi": MEAL("lqampv1762325397"),
  "white-handi": MEAL("sstssx1487349585"),
  nihari: MEAL("vvstvq1487342592"),
  daal: MEAL("sywrsu1511463066"),
  tikka: MEAL("qptpvt1487339892"),
  seekh: MEAL("04axct1763793018"),
  malai: MEAL("prjve31763486864"),
  reshmi: MEAL("4hzyvq1763792564"),
  chops: MEAL("8xuvhj1763794991"),
  "chk-biryani": MEAL("xrttsx1487339558"),
  "mtn-biryani": MEAL("xrttsx1487339558"),
  pulao: MEAL("xrttsx1487339558"),
  naan: MEAL("5mfmh01780158856"),
  "garlic-naan": MEAL("5mfmh01780158856"),
  roghni: MEAL("5mfmh01780158856"),
  roti: MEAL("5mfmh01780158856"),
  khameeri: MEAL("5mfmh01780158856"),
  zinger: MEAL("sbx7n71587673021"),
  club: MEAL("djdg8l1784578885"),
  fries: MEAL("j223gc1784579841"),
  shawarma: MEAL("kcv6hj1598733479"),
  soup: MEAL("1529446137"),
  fish: MEAL("uwxusv1487344500"),
  raita: DRINK("s4x0qj1487603933"),
  salad: MEAL("bqx8mc1782684286"),
  "mint-marg": DRINK("metwgh1606770327"),
  lassi: DRINK("9jeifz1487603885"),
  kulfi: MEAL("1xscby1764790242"),
  // bottled drinks: product shots on a soft brand-tinted backdrop, stored locally
  pepsi: "/images/drinks/pepsi.webp",
  coke: "/images/drinks/coke.webp",
  sprite: "/images/drinks/sprite.webp",
  fanta: "/images/drinks/fanta.webp",
  "7up": "/images/drinks/7up.webp",
};

/** Running offers (% off), shown as the orange badge on a card and applied to the price. */
export const DISH_DEAL: Record<string, number> = {
  "chk-biryani": 12,
  tikka: 10,
  zinger: 15,
  "mint-marg": 16,
  "white-handi": 12,
  shawarma: 10,
};

export const dealPrice = (price: number, pct = 0) => (pct ? Math.round((price * (1 - pct / 100)) / 10) * 10 : price);

/** Promo codes the cashier can type into the cart. */
export const PROMO_CODES: Record<string, { pct: number; label: string }> = {
  WELCOME10: { pct: 10, label: "Welcome 10% off" },
  SPICE15: { pct: 15, label: "Spice Route 15% off" },
  FAMILY20: { pct: 20, label: "Family feast 20% off" },
};

/** Real dish photos for the terminal's round category buttons, one signature dish per section.
    Cropped square and centred on the food (from TheMealDB / TheCocktailDB photos) so every circle is
    filled edge to edge; files live in public/images/categories. */
export const CATEGORY_PHOTO: Record<string, string> = Object.fromEntries(
  ["all", "popular", "curries", "bbq", "rice", "breads", "fastfood", "starters", "drinks", "desserts"].map((id) => [id, `/images/categories/${id}.webp`]),
);

/** Gift vouchers accepted as payment at the terminal (fixed value in Rs). */
export const GIFT_VOUCHERS: Record<string, { value: number; label: string }> = {
  GIFT500: { value: 500, label: "Gift voucher Rs 500" },
  GIFT1000: { value: 1000, label: "Gift voucher Rs 1,000" },
  GIFT2000: { value: 2000, label: "Gift voucher Rs 2,000" },
};
