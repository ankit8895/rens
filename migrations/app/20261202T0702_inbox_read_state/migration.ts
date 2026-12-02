#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/6ca685315521f5e4674f38c17f4ac86db468675ab5c2e65d7427e4da158491f2/contract';
import endContract from '../../snapshots/6ca685315521f5e4674f38c17f4ac86db468675ab5c2e65d7427e4da158491f2/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/9d5f7a61adb8275b51e8e52579ce7ccb6813807d3c76629bb6ca07355c2e949c/contract';
import startContract from '../../snapshots/9d5f7a61adb8275b51e8e52579ce7ccb6813807d3c76629bb6ca07355c2e949c/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'Notification',
        column: col('readAt', 'timestamptz(3)', {
          codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
        }),
      }),
      this.createIndex({
        schema: 'public',
        table: 'Notification',
        index: 'Notification_recipientId_readAt_idx_51a86344',
        columns: ['recipientId', 'readAt'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
