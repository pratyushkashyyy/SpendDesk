import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { db } from "../../lib/server/db";
import { cachedRead } from "../../lib/server/read-cache";
import { closeRedisCache } from "../../lib/server/redis-cache";
import { savedReports } from "../../lib/server/report-cache";
test(
  "app-wide Redis reads invalidate after report/product/export/metadata writes and preserve transactional reads",
  { skip: !process.env.REDIS_TEST_URL },
  async () => {
    const url = new URL(process.env.DATABASE_URL || "");
    const redis = new URL(process.env.REDIS_TEST_URL!);
    if (
      url.hostname !== "127.0.0.1" ||
      url.port !== "55432" ||
      redis.hostname !== "127.0.0.1" ||
      redis.port !== "16379"
    )
      throw Error("Isolated PostgreSQL and Redis required");
    const admin = postgres(url.toString());
    if (
      !(
        await admin`SELECT datname FROM pg_database WHERE datname='storedesk_read_cache_test'`
      ).length
    )
      await admin.unsafe("CREATE DATABASE storedesk_read_cache_test");
    await admin.end();
    url.pathname = "/storedesk_read_cache_test";
    process.env.DATABASE_URL = url.toString();
    process.env.REDIS_URL = redis.toString();
    const sql = db();
    try {
      for (const file of (await readdir("db/migrations"))
        .filter((f) => /^\d+.*\.sql$/.test(f))
        .sort())
        await sql.unsafe(await readFile("db/migrations/" + file, "utf8"));
      await sql`TRUNCATE stores,google_connections,export_jobs CASCADE`;
      const id = randomUUID();
      await sql`INSERT INTO google_connections(group_id,email,token_cipher) VALUES(1,'cache@example.test','unused')`;
      await sql`INSERT INTO stores(id,name,domain,cid,group_id) VALUES(${id},'Cache Store','cache.myshopify.com','123',1)`;
      const payload = {
        date: "2026-12-20",
        timezone: "Asia/Kolkata",
        currency: "INR",
        orders: 1,
        fetchedAt: "2026-12-21T00:00:00Z",
      };
      await sql`INSERT INTO reports(store_id,source,report_date,payload) VALUES(${id},'shop','2026-12-20',${sql.json(payload)})`;
      const read = () =>
        cachedRead(
          "report-test",
          [id],
          () =>
            sql`SELECT payload,checked_at FROM reports WHERE store_id=${id}`,
        );
      assert.equal((await read()).cache, "miss");
      const hit = await read();
      assert.equal(hit.cache, "hit");
      assert.ok(hit.value[0].checked_at instanceof Date);
      assert.equal(hit.value[0].payload.orders, 1);
      await sql`UPDATE reports SET payload=${sql.json({ ...payload, orders: 2 })} WHERE store_id=${id}`;
      assert.equal((await read()).cache, "miss");
      assert.equal((await read()).value[0].payload.orders, 2);
      const reports = await savedReports("2026-12-20", "2026-12-20");
      assert.ok(reports[0].checked_at instanceof Date);
      assert.ok(
        (await savedReports("2026-12-20", "2026-12-20"))[0]
          .checked_at instanceof Date,
      );
      await assert.rejects(
        sql.begin(async (tx) => {
          await tx`UPDATE reports SET payload=${tx.json({ ...payload, orders: 3 })} WHERE store_id=${id}`;
          assert.equal(
            (await savedReports("2026-12-20", "2026-12-20", tx))[0].payload
              .orders,
            3,
          );
          throw Error("Rollback test");
        }),
        /Rollback test/,
      );
      assert.equal(
        (await savedReports("2026-12-20", "2026-12-20"))[0].payload.orders,
        2,
      );
      let release!: () => void, entered!: () => void;
      const hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const first = sql.begin(async (tx) => {
        await tx`UPDATE reports SET payload=${tx.json({ ...payload, orders: 4 })} WHERE store_id=${id}`;
        entered();
        await hold;
      });
      await started;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        // An unrelated writer can commit while the first writer remains open.
        await Promise.race([
          sql`UPDATE stores SET name='Independent writer' WHERE id=${id}`,
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(Error("Cache invalidation blocked another writer")),
              2000,
            );
          }),
        ]);
        assert.equal((await read()).value[0].payload.orders, 2);
      } finally {
        clearTimeout(timer);
        release();
        await first;
      }
      assert.equal((await read()).value[0].payload.orders, 4);
      const productRead = () =>
        cachedRead(
          "product-test",
          [id],
          () =>
            sql`SELECT payload,checked_at FROM store_product_snapshots WHERE store_id=${id}`,
        );
      await productRead();
      assert.equal((await productRead()).cache, "hit");
      await sql`INSERT INTO store_product_snapshots(store_id,start_date,end_date,payload) VALUES(${id},'2026-12-20','2026-12-20',${sql.json({ products: [{ id: "1" }] })})`;
      assert.equal((await productRead()).cache, "miss");
      assert.equal((await productRead()).value[0].payload.products.length, 1);
      const [job] =
        await sql`INSERT INTO export_jobs(start_date,end_date,filename,status,csv) VALUES('2026-12-20','2026-12-20','test.csv','ready','saved csv') RETURNING id`;
      const download = () =>
        cachedRead(
          "download-test",
          [job.id],
          () =>
            sql`SELECT csv FROM export_jobs WHERE id=${job.id} AND status='ready'`,
        );
      await download();
      assert.equal((await download()).cache, "hit");
      await sql`DELETE FROM export_jobs WHERE id=${job.id}`;
      assert.equal((await download()).value.length, 0);
      const directory = () =>
        cachedRead(
          "directory-test",
          [],
          () =>
            sql`SELECT s.name,g.email FROM stores s JOIN google_connections g ON g.group_id=s.group_id`,
        );
      await directory();
      assert.equal((await directory()).cache, "hit");
      await sql`UPDATE google_connections SET email='new-cache@example.test' WHERE group_id=1`;
      assert.equal(
        (await directory()).value[0].email,
        "new-cache@example.test",
      );
      const triggers =
        await sql`SELECT tgrelid::regclass::text AS name FROM pg_trigger WHERE tgname='app_read_cache_changed' AND NOT tgisinternal`;
      assert.deepEqual(
        triggers.map((t) => t.name).sort(),
        [
          "stores",
          "google_connections",
          "settings",
          "reports",
          "report_ranges",
          "report_observations",
          "budget_states",
          "google_budget_events",
          "budget_observed_changes",
          "store_product_snapshots",
          "product_campaign_links",
          "export_jobs",
        ].sort(),
      );
      closeRedisCache();
      process.env.REDIS_URL = "redis://127.0.0.1:1";
      const fallback = await read();
      assert.equal(fallback.cache, "unavailable");
      assert.equal(fallback.value[0].payload.orders, 4);
    } finally {
      closeRedisCache();
      delete process.env.REDIS_URL;
      await sql.end();
    }
  },
);
