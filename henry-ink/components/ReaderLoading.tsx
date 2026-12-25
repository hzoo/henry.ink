import { useSignal } from '@preact/signals';
import { FIRST_LOOK_ID } from '@/src/lib/first-look';
import { openingName } from '@/src/lib/opening';

export function ReaderLoading({ url, message }: { url: string; message?: string }) {
  const continued = useSignal(!!document.getElementById(FIRST_LOOK_ID));
  const { name, site } = openingName(url);
  return <div class={`opening${continued.value ? ' continued' : ''}`} role="status">
    <p class="opening-name">{name}</p>
    <p class="opening-site">{message ?? site}</p>
  </div>;
}
