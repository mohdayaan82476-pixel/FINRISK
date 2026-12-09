import api from './api';

export const reportService = {
  downloadInvestigationReport: async (investigationId: string): Promise<Blob> => {
    const response = await api.get(`/reports/investigation/${investigationId}`, {
      responseType: 'blob',
    });
    return response.data;
  },

  downloadTransactionReport: async (transactionId: string): Promise<Blob> => {
    const response = await api.get(`/reports/transaction/${transactionId}`, {
      responseType: 'blob',
    });
    return response.data;
  },

  downloadComplianceSummaryReport: async (): Promise<Blob> => {
    const response = await api.get('/reports/compliance-summary', {
      responseType: 'blob',
    });
    return response.data;
  },
};
