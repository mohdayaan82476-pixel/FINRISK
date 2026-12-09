import api from './api';
import { Transaction, TransactionImportResponse } from '../types';

export const transactionService = {
  getTransactions: async (params?: {
    search?: string;
    transaction_type?: string;
    account_id?: string;
    limit?: number;
    skip?: number;
  }): Promise<{ transactions: Transaction[]; total: number }> => {
    const response = await api.get('/transactions/', { params });
    return response.data;
  },

  getTransactionById: async (transactionId: string): Promise<Transaction> => {
    const response = await api.get(`/transactions/${transactionId}`);
    return response.data;
  },

  createTransaction: async (data: {
    transaction_id: string;
    customer_id?: string;
    account_id: string;
    amount: number;
    currency?: string;
    transaction_type: 'debit' | 'credit';
    transaction_date: string;
    merchant?: string;
    beneficiary_id?: string;
    location?: string;
    channel?: string;
    transaction_status?: string;
    description: string;
  }): Promise<Transaction> => {
    const response = await api.post('/transactions/', data);
    return response.data;
  },

  uploadCSV: async (
    file: File,
    onUploadProgress?: (progress: number) => void,
  ): Promise<TransactionImportResponse> => {
    const formData = new FormData();
    formData.append('file', file);
    const response = await api.post<TransactionImportResponse>('/transactions/upload', formData, {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
      onUploadProgress: (event) => {
        if (event.total) {
          onUploadProgress?.(Math.min(100, Math.round((event.loaded / event.total) * 100)));
        }
      },
    });
    return response.data;
  },

  loadDemoData: async (): Promise<TransactionImportResponse> => {
    const response = await api.post<TransactionImportResponse>('/transactions/load-demo');
    return response.data;
  },

  downloadSampleCSV: async (): Promise<Blob> => {
    const response = await api.get('/transactions/sample-csv', {
      responseType: 'blob',
    });
    return response.data;
  },
};
