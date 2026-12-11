#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/64188afd4eb04f18e8f546a354cef79cdabf16b4451e95a9e9826b1ed7d9689f/contract';
import endContract from '../../snapshots/64188afd4eb04f18e8f546a354cef79cdabf16b4451e95a9e9826b1ed7d9689f/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/c5a678a70c74ab87e2e6ff26bf87201481172027bd4b18f7aa62a344c3e5b464/contract';
import startContract from '../../snapshots/c5a678a70c74ab87e2e6ff26bf87201481172027bd4b18f7aa62a344c3e5b464/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'OperatorAction',
        columns: [
          col('action', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('eventId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('operatorId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('outcome', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('recipientId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createIndex({
        schema: 'public',
        table: 'EventRecipientDelivery',
        index: 'EventRecipientDelivery_createdAt_idx_9575dbd7',
        columns: ['createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'OperatorAction',
        index: 'OperatorAction_createdAt_idx_9575dbd7',
        columns: ['createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'OperatorAction',
        index: 'OperatorAction_eventId_recipientId_idx_1ff86983',
        columns: ['eventId', 'recipientId'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
