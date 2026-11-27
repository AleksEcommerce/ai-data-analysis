// Synthetic fixtures for visual development. No store/customer data is included.
export const months = ['May', 'Jun', 'Jul', 'Aug', 'Sep'];
export const series = {
  sales: [185, 188, 204, 231, 237, 234, 224, 220, 219, 214, 195, 189, 186, 174, 113, 66, 60],
  sessions: [56, 55, 55, 54, 57, 63, 65, 65, 63, 60, 58, 57, 55, 52, 25, 11, 9],
  aov: [34, 34, 34, 35, 38, 39, 37, 36, 35, 38, 42, 44],
  conversion: [3.8, 3.9, 4.2, 4.3, 4.2, 3.9, 3.5, 3.4, 3.3, 3.2, 3.3, 3.3],
};
export type BarDatum = { label: string; value: number; display: string };
export const products: BarDatum[] = [
  { label: 'Daily Essentials Set · Puremetics · Standard', value: 140, display: '$140K' },
  { label: 'Care Collection · Puremetics · Gift box', value: 89, display: '$89K' },
  { label: 'Shower Collection · Puremetics · Standard', value: 82, display: '$82K' },
  { label: 'Seasonal Collection · Puremetics · Limited edition', value: 75, display: '$75K' },
  { label: 'Body Care Set · Puremetics · Standard', value: 66, display: '$66K' },
];
export const locations: BarDatum[] = ['Germany · Berlin', 'Germany · Hamburg', 'Germany · Munich', 'Austria · Vienna', 'Germany · Cologne'].map((label, i) => ({label, value: 41-i*4, display: `${(4.1-i*.4).toFixed(1)}K`}));
export const socialSales: BarDatum[] = [{label:'facebook',value:106,display:'$106K'},{label:'instagram',value:45,display:'$45K'},{label:'youtube',value:2,display:'$2K'},{label:'pinterest',value:1,display:'$1K'}];
export const socialSessions: BarDatum[] = [{label:'facebook',value:109,display:'109K'},{label:'instagram',value:44,display:'44K'},{label:'youtube',value:3,display:'3K'},{label:'pinterest',value:1,display:'1K'}];
export const referrers: BarDatum[] = [{label:'Direct · None',value:58,display:'58K'},{label:'Social · facebook',value:32,display:'32K'},{label:'Search · google',value:25,display:'25K'},{label:'Social · instagram',value:17,display:'17K'},{label:'Email · newsletter',value:14,display:'14K'}];
export const channels = [{label:'Online Store',value:48,display:'$424K'},{label:'Wholesale',value:34,display:'$300K'},{label:'Subscriptions',value:13,display:'$115K'},{label:'Point of Sale',value:5,display:'$44K'}];
export const devices = [{label:'Mobile',value:88,display:'212K'},{label:'Desktop',value:8,display:'19K'},{label:'Tablet',value:3,display:'7K'},{label:'Other',value:1,display:'2K'}];
export const breakdown = [['Gross sales','$1,080,000.00'],['Discounts','−$190,000.00'],['Sales reversals','−$12,000.00'],['Net sales','$878,000.00'],['Shipping charges','$14,000.00'],['Return fees','$0.00'],['Taxes','$8,000.00'],['Total sales','$900,000.00']];
export const landing = [['Product · /products/daily-essentials','61,200'],['Product · /products/shower-collection','35,600'],['Homepage · /','23,000'],['Collection · /collections/body-care','17,500'],['Product · /products/seasonal-set','12,700'],['Collection · /collections/gifts','10,800'],['Product · /products/body-care-set','9,900'],['Custom Page · /pages/about','9,100']];
export const cohorts = [
 [4.6,11.4,8,7,5.1,4.3,3.8,3.3], [1.9,10.1,7.2,6,3.7,3.5,3.3,3.2], [5.5,13.9,9.7,7.8,5.7,5,4.8], [5.5,13.4,8.8,7.3,5.6,4.7], [8.5,12.9,8.8,8.5,6.1], [6.6,12.2,8.1,7.8], [4.1,9.7,6.5], [3,7.5], [2.3],
];
