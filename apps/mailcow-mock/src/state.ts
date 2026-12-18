export interface MockDomain {
  domain: string;
  description: string;
  aliases: number;
  mailboxes: number;
  defquota: number; // MiB
  maxquota: number; // MiB per mailbox
  quota: number; // MiB whole domain
  active: 0 | 1;
  backupmx: 0 | 1;
  gal: 0 | 1;
  relay_all_recipients: 0 | 1;
  relay_unknown_only: 0 | 1;
  tags: string[];
  created: string;
  modified: string | null;
}

export interface MockMailbox {
  local_part: string;
  domain: string;
  name: string;
  quota: number; // MiB (0 = unlimited)
  active: 0 | 1 | 2;
  tags: string[];
  created: string;
  modified: string | null;
}

export interface MockAlias {
  id: number;
  address: string;
  domain: string;
  goto: string[];
  active: 0 | 1;
  sogo_visible: 0 | 1;
  internal: 0 | 1;
  sender_allowed: 0 | 1;
  goto_null: 0 | 1;
  goto_spam: 0 | 1;
  goto_ham: 0 | 1;
  public_comment: string;
  private_comment: string;
  created: string;
  modified: string | null;
}

export interface MockDkim {
  selector: string;
  length: number;
}

export type FailMode = 'timeout' | 'http500' | 'danger';

export class MockState {
  domains = new Map<string, MockDomain>();
  mailboxes = new Map<string, MockMailbox>(); // key: full address
  aliases: MockAlias[] = [];
  dkim = new Map<string, MockDkim>();
  nextAliasId = 1;
  failNext: FailMode | null = null;

  clear(): void {
    this.domains.clear();
    this.mailboxes.clear();
    this.aliases = [];
    this.dkim.clear();
    this.nextAliasId = 1;
    this.failNext = null;
  }
}
