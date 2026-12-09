import api from './api';
import { AuditEvent, SecuritySummary } from '../types';

export const auditService = {
  getEvents: async (params?: {
    entity_type?: string;
    entity_id?: string;
    category?: string;
    limit?: number;
    skip?: number;
  }): Promise<{ events: AuditEvent[]; total: number }> => {
    const response = await api.get('/audit/', { params });
    return response.data;
  },

  getSecuritySummary: async (): Promise<SecuritySummary> => {
    const response = await api.get<SecuritySummary>('/audit/security-summary');
    return response.data;
  },
};
