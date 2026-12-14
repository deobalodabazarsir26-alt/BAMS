import { User, BLOAccount, Bank, BankBranch, Department, Designation, AccountCategory } from '../types';

export const API_URL = 'https://script.google.com/macros/s/AKfycbz8xHsYyAkeY0sIfvhd1T5HgC6tvxrkhYbMDNbJwQchk4mW8pSk2pvHvlnYe76zHUCJvw/exec';

export const safeFetch = async (url: string, options: RequestInit = {}) => {
  let response: Response;
  try {
    response = await fetch(url, {
      ...options,
      redirect: 'follow'
    });
  } catch (err: any) {
    const msg = err?.message || String(err);
    if (err instanceof TypeError || /NetworkError|Failed to fetch/i.test(msg)) {
      throw new Error(
        'Network error while connecting to Google Apps Script. If uploading a file, try a smaller PDF/image or ensure the updated Apps Script is deployed with access set to "Anyone".'
      );
    }
    throw err;
  }
  if (!response.ok) throw new Error(`Network response error: ${response.status}`);
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error("Invalid server response format");
  }
};

export const readAndCompressPassbookFile = (file: File, maxBytes = 4 * 1024 * 1024): Promise<string> => {
  return new Promise((resolve, reject) => {
    const isImage = file.type.startsWith('image/') || /\.(jpe?g|png|webp|bmp|gif)$/i.test(file.name);
    if (!isImage && file.size > maxBytes) {
      reject(new Error('Upload Failed: This file exceeds the 4 MB restriction. Please upload a smaller document.'));
      return;
    }
    if (isImage && file.size > 15 * 1024 * 1024) {
      reject(new Error('Upload Failed: Image exceeds 15 MB. Please choose a smaller image.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read the selected file.'));
    reader.onloadend = () => {
      const dataUrl = reader.result as string;
      if (!isImage || file.size <= 250 * 1024) {
        resolve(dataUrl);
        return;
      }

      const img = new Image();
      img.onerror = () => {
        if (file.size > maxBytes) {
          reject(new Error('Upload Failed: This file exceeds the 4 MB restriction.'));
        } else {
          resolve(dataUrl);
        }
      };
      img.onload = () => {
        const MAX_DIM = 1400;
        let { width, height } = img;
        if (width > MAX_DIM || height > MAX_DIM) {
          if (width > height) {
            height = Math.round((height * MAX_DIM) / width);
            width = MAX_DIM;
          } else {
            width = Math.round((width * MAX_DIM) / height);
            height = MAX_DIM;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          if (file.size > maxBytes) {
            reject(new Error('Upload Failed: This file exceeds the 4 MB restriction.'));
          } else {
            resolve(dataUrl);
          }
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const compressed = canvas.toDataURL('image/jpeg', 0.72);
        const finalData = compressed.length < dataUrl.length ? compressed : dataUrl;
        const approxBytes = Math.ceil((finalData.length * 3) / 4);
        if (approxBytes > maxBytes) {
          reject(new Error('Upload Failed: File remains larger than 4 MB after compression. Please use a smaller file.'));
          return;
        }
        resolve(finalData);
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
};

export const fetchAllData = async (): Promise<{ 
  users: User[], 
  accounts: BLOAccount[], 
  avihitAccounts: BLOAccount[],
  supervisorAccounts: BLOAccount[],
  banks: Bank[], 
  branches: BankBranch[],
  departments: Department[],
  designations: Designation[]
}> => {
  try {
    return await safeFetch(API_URL);
  } catch (error) {
    console.error("Fetch Data Error:", error);
    throw error;
  }
};

export const updateAccountOnSheet = async (account: BLOAccount, type: AccountCategory = 'blo'): Promise<{success: boolean, message?: string}> => {
  const actionMap: Record<AccountCategory, string> = {
    blo: 'updateAccount',
    avihit: 'updateAvihitAccount',
    supervisor: 'updateSupervisorAccount'
  };

  const bodyStr = JSON.stringify({ action: actionMap[type], payload: account });

  try {
    return await safeFetch(API_URL, {
      method: 'POST',
      body: bodyStr
    });
  } catch (error: any) {
    const errMsg = error?.message || String(error);
    if (/Network error|NetworkError|Failed to fetch/i.test(errMsg)) {
      const payloadMB = (bodyStr.length / (1024 * 1024)).toFixed(2);
      try {
        const pingRes = await safeFetch(API_URL, {
          method: 'POST',
          body: JSON.stringify({ action: 'ping', payload: {} })
        });
        if (!pingRes?.version) {
          return {
            success: false,
            message: `Google Apps Script backend is still running an older version (upload timed out). Please copy the latest APPS_SCRIPT.gs to script.google.com and click Deploy > Manage deployments > Edit > New version > Deploy.`
          };
        }
        return {
          success: false,
          message: `File upload (${payloadMB} MB) failed due to network timeout or Google Apps Script size/execution limit. Please try a smaller PDF or compressed image (< 1.5 MB).`
        };
      } catch {
        return {
          success: false,
          message: `Cannot send POST request (${payloadMB} MB) to Google Apps Script. Verify the Web App is deployed with "Who has access: Anyone" and disable any browser tracking/ad-blocker blocking script.googleusercontent.com.`
        };
      }
    }
    return { success: false, message: errMsg };
  }
};

export const updateVerificationOnSheet = async (bloId: string, verified: 'yes' | 'no', type: AccountCategory = 'blo'): Promise<boolean> => {
  const actionMap: Record<AccountCategory, string> = {
    blo: 'verifyAccount',
    avihit: 'verifyAvihitAccount',
    supervisor: 'verifySupervisorAccount'
  };

  try {
    const res = await safeFetch(API_URL, {
      method: 'POST',
      body: JSON.stringify({ action: actionMap[type], payload: { BLO_ID: bloId, Verified: verified } })
    });
    return res.success;
  } catch (error) {
    return false;
  }
};

export const updateUserOnSheet = async (user: User): Promise<{success: boolean, message?: string}> => {
  try {
    return await safeFetch(API_URL, {
      method: 'POST',
      body: JSON.stringify({ action: 'updateUser', payload: user })
    });
  } catch (error) {
    return { success: false, message: error.toString() };
  }
};

export const addBankOnSheet = async (bank: Bank): Promise<boolean> => {
  try {
    const res = await safeFetch(API_URL, {
      method: 'POST',
      body: JSON.stringify({ action: 'addBank', payload: bank })
    });
    return res.success;
  } catch (error) { return false; }
};

export const addBranchOnSheet = async (branch: BankBranch): Promise<boolean> => {
  try {
    const res = await safeFetch(API_URL, {
      method: 'POST',
      body: JSON.stringify({ action: 'addBranch', payload: branch })
    });
    return res.success;
  } catch (error) { return false; }
};