import api from './api';
import { DocumentItem } from '../types';

export const documentService = {
  uploadDocument: async (
    file: File,
    docType: string = 'Financial Guideline',
    onUploadProgress?: (progress: number) => void,
  ): Promise<DocumentItem> => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('doc_type', docType);
    const response = await api.post<DocumentItem>('/documents/upload', formData, {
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

  getDocuments: async (): Promise<DocumentItem[]> => {
    const response = await api.get('/documents/');
    return response.data;
  },

  reindexDocument: async (documentId: string): Promise<DocumentItem> => {
    const response = await api.post<DocumentItem>(`/documents/${documentId}/reindex`);
    return response.data;
  },

  deleteDocument: async (documentId: string): Promise<{ success: boolean; message: string }> => {
    const response = await api.delete(`/documents/${documentId}`);
    return response.data;
  },

  getDocumentStatus: async (documentId: string): Promise<DocumentItem> => {
    const response = await api.get(`/documents/${documentId}/status`);
    return response.data;
  },
};
