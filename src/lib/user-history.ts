import "server-only";
import { prisma } from "./prisma";

/** Riwayat yang membuat akun tidak boleh dihapus permanen (hanya dinonaktifkan). */
export async function userHistory(userId: string): Promise<string[]> {
  const counts = await Promise.all([
    prisma.booking.count({ where: { OR: [{ userId }, { createdById: userId }] } }),
    prisma.instructorBlock.count({ where: { instructorId: userId } }),
    prisma.logbookEntry.count({ where: { instructorId: userId } }),
    prisma.payment.count({ where: { validatedById: userId } }),
    prisma.refund.count({ where: { processedById: userId } }),
    prisma.profile.count({ where: { reviewedById: userId } }),
    prisma.document.count({ where: { reviewedById: userId } }),
    prisma.company.count({ where: { reviewedById: userId } }),
    prisma.companyDocument.count({ where: { OR: [{ uploadedById: userId }, { reviewedById: userId }] } }),
    prisma.companyInvoice.count({ where: { OR: [{ createdById: userId }, { validatedById: userId }] } }),
  ]);
  const labels = ["booking", "jadwal instruktur", "logbook", "validasi pembayaran", "proses refund", "verifikasi profil", "verifikasi dokumen", "verifikasi perusahaan", "dokumen perusahaan", "invoice perusahaan"];
  return labels.flatMap((label, i) => (counts[i] ? [`${counts[i]} ${label}`] : []));
}
