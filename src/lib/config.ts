/** Aturan bisnis yang bisa disesuaikan. */
export const RULES = {
  /** Lama slot ditahan saat booking menunggu review admin. */
  reviewHoldHours: 48,
  /** Batas waktu pembayaran setelah booking siap dibayar. */
  paymentHoldHours: 24,
  /** Booking paling cepat H+N dari hari ini (WIB). */
  minLeadDays: 2,
  /** Booking paling jauh H+N. */
  maxLeadDays: 180,
  /** DRY lease: durasi minimal & maksimal (jam). */
  dryMinHours: 1,
  dryMaxHours: 12,
  /** Jam operasional simulator (WIB) untuk DRY lease. */
  openHour: 6,
  closeHour: 22,
  /** Wet lease (training): maksimal peserta per sesi 4 jam pada satu unit. */
  wetMaxPersons: 2,
  /** User boleh batal/reschedule sendiri sampai H-N sebelum sesi. */
  selfServiceCutoffDays: 3,
} as const;
