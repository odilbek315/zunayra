import { describe, expect, it } from 'vitest';
import { createDomainSchema, domainName, updateDomainSchema } from '../../src/modules/domains/domains.schemas.js';

describe('domainName', () => {
  it('trims and lowercases', () => {
    expect(domainName.parse(' Company.UZ ')).toBe('company.uz');
    expect(domainName.parse('Mail.Sub-Domain.Example.COM')).toBe('mail.sub-domain.example.com');
  });

  it.each([
    '-bad.uz',
    'bad-.uz',
    'nodot',
    'a..uz',
    'company.u',
    'company.u2',
    'comp any.uz',
    'under_score.uz',
    '.uz',
    'company.uz.',
    `${'a'.repeat(64)}.uz`,
    `${Array.from({ length: 5 }, () => 'a'.repeat(63)).join('.')}.uz`, // > 253
    '',
  ])('rejects %j', (v) => {
    expect(domainName.safeParse(v).success).toBe(false);
  });

  it('accepts 63-char labels', () => {
    expect(domainName.safeParse(`${'a'.repeat(63)}.uz`).success).toBe(true);
  });
});

describe('createDomainSchema', () => {
  it('applies defaults', () => {
    expect(createDomainSchema.parse({ name: ' X.UZ ' })).toEqual({
      name: 'x.uz',
      maxMailboxes: 50,
      maxAliases: 400,
      totalQuotaMiB: 10240,
      defaultMailboxQuotaMiB: 1024,
      maxMailboxQuotaMiB: 5120,
    });
  });

  it('enforces ranges', () => {
    expect(createDomainSchema.safeParse({ name: 'x.uz', maxMailboxes: 0 }).success).toBe(false);
    expect(createDomainSchema.safeParse({ name: 'x.uz', maxMailboxes: 10001 }).success).toBe(false);
    expect(createDomainSchema.safeParse({ name: 'x.uz', maxAliases: 0 }).success).toBe(true);
    expect(createDomainSchema.safeParse({ name: 'x.uz', maxAliases: -1 }).success).toBe(false);
    expect(createDomainSchema.safeParse({ name: 'x.uz', totalQuotaMiB: 10_485_761 }).success).toBe(false);
  });

  it('refines defaultMailboxQuotaMiB <= maxMailboxQuotaMiB <= totalQuotaMiB', () => {
    expect(createDomainSchema.safeParse({ name: 'x.uz', defaultMailboxQuotaMiB: 6000 }).success).toBe(false);
    expect(createDomainSchema.safeParse({ name: 'x.uz', totalQuotaMiB: 4000 }).success).toBe(false);
    expect(
      createDomainSchema.safeParse({ name: 'x.uz', totalQuotaMiB: 100, maxMailboxQuotaMiB: 100, defaultMailboxQuotaMiB: 100 })
        .success,
    ).toBe(true);
  });
});

describe('updateDomainSchema', () => {
  it('requires at least one field and accepts partial updates', () => {
    expect(updateDomainSchema.safeParse({}).success).toBe(false);
    expect(updateDomainSchema.parse({ isActive: false })).toEqual({ isActive: false });
    expect(updateDomainSchema.safeParse({ name: 'y.uz' }).success).toBe(false);
  });
});
