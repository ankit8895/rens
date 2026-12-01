#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/2527013e7303d8970c4848951fd06ca1f0ef5f7923cba98563618394ec39b4ed/contract';
import startContract from '../../snapshots/2527013e7303d8970c4848951fd06ca1f0ef5f7923cba98563618394ec39b4ed/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/4d22be3918c741677f75a6480652c7b1f7a3581482dbb22bd80de06322792caf/contract';
import endContract from '../../snapshots/4d22be3918c741677f75a6480652c7b1f7a3581482dbb22bd80de06322792caf/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  col,
  fn,
  lit,
  primaryKey,
  sql,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'EventRecipientDelivery',
        columns: [
          col('attempts', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('deliveredAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('eventId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('lastErrorCode', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('nextAttemptAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('recipientId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('status', 'text', {
            notNull: true,
            default: lit('pending'),
            codecRef: { codecId: 'pg/text@1' },
          }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addColumn({
        schema: 'public',
        table: 'ProductEventOutbox',
        column: col('completedAt', 'timestamptz(3)', {
          codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'ProductEventOutbox',
        column: col('destination', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'ProductEventOutbox',
        column: col('digestKeyVersion', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'ProductEventOutbox',
        column: col('envelopeDigest', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'ProductEventOutbox',
        column: col('message', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'ProductEventOutbox',
        column: col('status', 'text', {
          notNull: true,
          default: lit('pending'),
          codecRef: { codecId: 'pg/text@1' },
        }),
      }),
      this.addColumn({
        schema: 'public',
        table: 'ProductEventOutbox',
        column: col('title', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addUnique({
        schema: 'public',
        table: 'EventRecipientDelivery',
        constraint: 'EventRecipientDelivery_eventId_recipientId_key',
        columns: ['eventId', 'recipientId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'EventRecipientDelivery',
        index: 'EventRecipientDelivery_eventId_idx_6a266d47',
        columns: ['eventId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'EventRecipientDelivery',
        index: 'EventRecipientDelivery_recipientId_idx_c9527cf8',
        columns: ['recipientId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'EventRecipientDelivery',
        index: 'EventRecipientDelivery_status_nextAttemptAt_idx_8ba20615',
        columns: ['status', 'nextAttemptAt'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'EventRecipientDelivery',
        foreignKey: {
          name: 'EventRecipientDelivery_eventId_fkey',
          columns: ['eventId'],
          references: { schema: 'public', table: 'ProductEventOutbox', columns: ['eventId'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'EventRecipientDelivery',
        foreignKey: {
          name: 'EventRecipientDelivery_recipientId_fkey',
          columns: ['recipientId'],
          references: { schema: 'public', table: 'Recipient', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
