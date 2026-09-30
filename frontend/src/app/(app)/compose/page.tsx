import type { Metadata } from 'next';
import { ComposeView } from './ComposeView';

export const metadata: Metadata = { title: 'Compose' };

export default function ComposePage() {
  return <ComposeView />;
}
