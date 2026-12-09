import api from './api';
import { Investigation } from '../types';
import { AccountInvestigationAnalysis } from '../types';

export const investigationService = {
  createInvestigation: async (data: {
    investigation_type?: 'Transaction' | 'Account';
    transaction_id?: string;
    account_id: string;
    alert_id?: string;
    transaction_ids?: string[];
    alert_ids?: string[];
    notes?: string;
    status?: string;
    title?: string;
    description?: string;
    priority?: string;
    assigned_analyst?: string;
  }): Promise<Investigation> => {
    const response = await api.post<Investigation>('/investigations/', data);
    return response.data;
  },

  getAccountAnalysis: async (accountId: string): Promise<AccountInvestigationAnalysis> =>
    (await api.get<AccountInvestigationAnalysis>(`/investigations/account-analysis/${encodeURIComponent(accountId)}`)).data,

  getInvestigations: async (params?: {
    status?: string;
    limit?: number;
    skip?: number;
    search?: string;
    risk_category?: string;
    priority?: string;
    investigation_type?: 'Transaction' | 'Account';
    sort_by?: 'created_at' | 'priority';
    order?: 'asc' | 'desc';
  }): Promise<{ investigations: Investigation[]; total: number }> => {
    const response = await api.get('/investigations/', { params });
    return response.data;
  },

  getStats: async (): Promise<{ total: number; transaction_investigations: number; account_investigations: number; total_transactions_analyzed: number; total_risk_alerts: number; open: number; under_review: number; under_investigation: number; high_risk: number; resolved: number }> =>
    (await api.get('/investigations/stats')).data,

  getInvestigationById: async (investigationId: string): Promise<Investigation> => {
    const response = await api.get<Investigation>(`/investigations/${investigationId}`);
    return response.data;
  },

  updateInvestigation: async (
    investigationId: string,
    data: {
      status?: string;
      notes?: string;
      findings?: string;
      recommendations?: string;
      resolution_summary?: string;
      assigned_analyst?: string;
      evidence_document_ids?: string[];
    }
  ): Promise<Investigation> => {
    const response = await api.patch<Investigation>(`/investigations/${investigationId}`, data);
    return response.data;
  },
};
