/**
 * Cek cepat database: koneksi, ekstensi btree_gist, migrasi, dan constraint
 * anti-bentrok. Jalankan: `npm run db:check`. Tidak mencetak connection string.
 */
import { config } from "dotenv";
import { Client } from "pg";

config({ path: ".env.local", quiet: true });
config({ quiet: true });

async function main() {
  const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL / DATABASE_URL_UNPOOLED belum ada di .env.local");
  const db = new Client({ connectionString: url });
  await db.connect();
  const ok = (label: string, pass: boolean) => console.log(`${pass ? "OK  " : "GAGAL"}  ${label}`);

  const v = await db.query("select current_database() as db, version() as v");
  ok(`Terhubung ke database "${v.rows[0].db}"`, true);

  const ext = await db.query("select 1 from pg_extension where extname = 'btree_gist'");
  ok("Ekstensi btree_gist aktif", ext.rowCount === 1);

  const mig = await db
    .query(`select migration_name from "_prisma_migrations" where finished_at is not null order by finished_at`)
    .catch(() => ({ rows: [] as { migration_name: string }[] }));
  ok(`Migrasi terpasang: ${mig.rows.map((r) => r.migration_name).join(", ") || "(belum ada)"}`, mig.rows.length > 0);

  const cons = await db.query(
    `select conname from pg_constraint where conname in ('Reservation_no_overlap','InstructorBlock_no_overlap')`,
  );
  ok("Constraint anti-bentrok (Reservation & InstructorBlock)", cons.rowCount === 2);

  const sims = await db.query(`select count(*)::int as n from "Simulator"`).catch(() => ({ rows: [{ n: 0 }] }));
  console.log(`      Simulator terdaftar: ${sims.rows[0].n}`);
  await db.end();
}

main().catch((e) => {
  console.error("GAGAL ", e instanceof Error ? e.message : e);
  process.exit(1);
});
