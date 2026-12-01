#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/4d22be3918c741677f75a6480652c7b1f7a3581482dbb22bd80de06322792caf/contract';
import startContract from '../../snapshots/4d22be3918c741677f75a6480652c7b1f7a3581482dbb22bd80de06322792caf/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/9d5f7a61adb8275b51e8e52579ce7ccb6813807d3c76629bb6ca07355c2e949c/contract';
import endContract from '../../snapshots/9d5f7a61adb8275b51e8e52579ce7ccb6813807d3c76629bb6ca07355c2e949c/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropConstraint({
        schema: 'public',
        table: 'EventRecipientDelivery',
        constraint: 'EventRecipientDelivery_recipientId_fkey',
        kind: 'foreignKey',
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
