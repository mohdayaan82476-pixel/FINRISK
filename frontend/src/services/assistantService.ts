import api from './api';
import { ChatConversation, ChatMessage } from '../types';

export const assistantService = {
  ask: async (
    question: string,
    context?: { transaction_id?: string; account_id?: string; conversation_id?: string; model_preference?: string }
  ): Promise<ChatMessage> => {
    const response = await api.post<ChatMessage>('/assistant/ask', {
      question,
      transaction_id: context?.transaction_id,
      account_id: context?.account_id,
      conversation_id: context?.conversation_id,
      model_preference: context?.model_preference,
    });
    return response.data;
  },

  getHistory: async (conversationId?: string): Promise<ChatMessage[]> => {
    const response = await api.get<ChatMessage[]>('/assistant/history', { params: conversationId ? { conversation_id: conversationId } : {} });
    return response.data;
  },

  getConversations: async (): Promise<ChatConversation[]> => (await api.get<ChatConversation[]>('/assistant/conversations')).data,

  clearHistory: async (conversationId?: string): Promise<{ success: boolean }> => {
    const response = await api.post('/assistant/clear', { conversation_id: conversationId });
    return response.data;
  },

  getStatus: async (): Promise<{
    gemini_configured: boolean;
    model: string;
    qwen_configured?: boolean;
    qwen_model?: string;
    mode: string;
    available_providers?: string[];
  }> => {
    const response = await api.get('/assistant/status');
    return response.data;
  },
};
