import { AccountCategory, BLOAccount } from '../types';

export type AccountStatus = 'verified' | 'pending' | 'not_entered';

export interface AccountWithCategory {
  account: BLOAccount;
  category: AccountCategory;
}

export const CATEGORY_LABELS: Record<AccountCategory, string> = {
  blo: 'BLO',
  avihit: 'Avihit',
  supervisor: 'Supervisor'
};

export const normalizeAccountNumber = (value: string | number | undefined | null): string => {
  if (value === undefined || value === null) return '';
  return String(value).replace(/^'+/, '').replace(/\D/g, '').trim();
};

export const isAccountEntered = (account: BLOAccount): boolean => {
  return String(account.Account_Number || '').replace(/^'+/, '').trim() !== '';
};

export const getAccountStatus = (account: BLOAccount): AccountStatus => {
  if (account.Verified === 'yes') return 'verified';
  if (isAccountEntered(account)) return 'pending';
  return 'not_entered';
};

export const formatUnitCode = (
  account: BLOAccount,
  category: AccountCategory
): string => {
  const raw = category === 'supervisor' ? account.Sector_No : account.Part_No;
  const padded = raw !== undefined && raw !== null && raw !== '' ? String(raw).padStart(3, '0') : '000';
  return category === 'supervisor' ? `S-${padded}` : `P-${padded}`;
};

export const buildDuplicateAccountMap = (
  allRecords: AccountWithCategory[]
): Map<string, AccountWithCategory[]> => {
  const map = new Map<string, AccountWithCategory[]>();
  allRecords.forEach(item => {
    const norm = normalizeAccountNumber(item.account.Account_Number);
    if (norm.length < 5) return;
    const list = map.get(norm);
    if (list) {
      list.push(item);
    } else {
      map.set(norm, [item]);
    }
  });
  return map;
};

export const getDuplicateMatches = (
  duplicateMap: Map<string, AccountWithCategory[]>,
  accountNumber: string | undefined,
  excludeCategory: AccountCategory,
  excludeBloId: string
): AccountWithCategory[] => {
  const norm = normalizeAccountNumber(accountNumber);
  if (norm.length < 5) return [];
  const matches = duplicateMap.get(norm);
  if (!matches || matches.length === 0) return [];
  return matches.filter(
    item => !(item.category === excludeCategory && String(item.account.BLO_ID) === String(excludeBloId))
  );
};

export const getDrivePreviewUrl = (docUrl: string): string => {
  if (!docUrl.includes('drive.google.com')) return docUrl;
  const match = docUrl.match(/\/d\/([-\w]{25,})/) || docUrl.match(/[?&]id=([-\w]{25,})/);
  if (match) {
    return `https://drive.google.com/file/d/${match[1]}/preview`;
  }
  return docUrl.replace('/view?usp=sharing', '/preview').replace('/view', '/preview');
};

export const getDocumentViewUrl = (docUrl: string): string => {
  if (!docUrl) return '';
  if (docUrl.includes('drive.google.com')) {
    const match = docUrl.match(/\/d\/([-\w]{25,})/) || docUrl.match(/[?&]id=([-\w]{25,})/);
    if (match) {
      return `https://drive.google.com/file/d/${match[1]}/view?usp=sharing`;
    }
    return docUrl.replace('/preview', '/view');
  }
  return docUrl;
};

export const openDocumentInNewTab = (docUrl: string): boolean => {
  if (!docUrl) return false;
  if (docUrl.startsWith('data:')) {
    try {
      const parts = docUrl.split(',');
      if (parts.length < 2) return false;
      const mimeMatch = parts[0].match(/^data:([^;]+)/);
      const mimeType = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
      const byteString = atob(parts[1]);
      const bytes = new Uint8Array(byteString.length);
      for (let i = 0; i < byteString.length; i++) {
        bytes[i] = byteString.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: mimeType });
      const blobUrl = URL.createObjectURL(blob);
      window.open(blobUrl, '_blank', 'noopener,noreferrer');
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
      return true;
    } catch {
      return false;
    }
  }
  const targetUrl = getDocumentViewUrl(docUrl);
  window.open(targetUrl, '_blank', 'noopener,noreferrer');
  return true;
};
