#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/6ca685315521f5e4674f38c17f4ac86db468675ab5c2e65d7427e4da158491f2/contract';
import startContract from '../../snapshots/6ca685315521f5e4674f38c17f4ac86db468675ab5c2e65d7427e4da158491f2/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/c5a678a70c74ab87e2e6ff26bf87201481172027bd4b18f7aa62a344c3e5b464/contract';
import endContract from '../../snapshots/c5a678a70c74ab87e2e6ff26bf87201481172027bd4b18f7aa62a344c3e5b464/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'RecipientTombstone',
        columns: [
          col('deletedAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
