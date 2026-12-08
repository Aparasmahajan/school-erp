import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import type { ChannelStates, MessageChannel, SentTo } from './types';

export const CHANNEL_LABEL: Record<MessageChannel, string> = { SMS: 'SMS', WHATSAPP: 'WhatsApp', EMAIL: 'Email' };

/** Which of SMS, WhatsApp and email this school's server can send. */
export function useChannels() {
  return useQuery({
    queryKey: ['channels'],
    queryFn: () => api<{ channels: ChannelStates }>('/api/messages/channels').then((r) => r.channels),
    staleTime: 5 * 60_000,
  });
}

/** "Sent by SMS to ••••••962." */
export function sentText(sent: SentTo | null | undefined, test: boolean): string {
  if (!sent) return '';
  const how = `${CHANNEL_LABEL[sent.channel]} to ${sent.to}`;
  return test ? `${how}: test mode, so it is printed in the server's window instead of being sent.` : `Sending the link by ${how}.`;
}
