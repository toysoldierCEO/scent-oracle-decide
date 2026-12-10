import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import ModeSelector, { type LayerModes } from './ModeSelector';

const emptyModes: LayerModes = { balance: null, bold: null, smooth: null, wild: null };
let root: Root | null = null;

afterEach(() => {
  act(() => { root?.unmount(); });
  root = null;
  document.body.innerHTML = '';
});

function render(element: React.ReactElement<ComponentProps<typeof ModeSelector>>) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const rerender = (next: typeof element) => act(() => { root?.render(next); });
  rerender(element);
  return { rerender };
}

function modeButton(mood: string) {
  return Array.from(document.querySelectorAll('button'))
    .find((button) => button.textContent === mood)!;
}

function click(button: HTMLButtonElement) {
  act(() => { button.click(); });
}

describe('ModeSelector availability', () => {
  it('keeps unloaded modes interactive in the fixed rail without unavailable styling', () => {
    const onSelectMood = vi.fn();
    render(<ModeSelector layerModes={emptyModes} selectedMood="balance" onSelectMood={onSelectMood} familyColors={{}} />);

    const buttons = Array.from(document.querySelectorAll('button'));
    expect(buttons.map((button) => button.textContent)).toEqual(['balance', 'bold', 'smooth', 'wild']);
    const bold = modeButton('bold');
    expect(bold).toBeEnabled();
    expect(bold).toHaveAttribute('data-mode-status', 'unloaded');
    expect(bold).not.toHaveClass('opacity-40');
    click(bold);
    expect(onSelectMood).toHaveBeenCalledWith('bold');
  });

  it('shows simultaneous loading states with accessible mode labels', () => {
    render(<ModeSelector
      layerModes={emptyModes}
      selectedMood="balance"
      onSelectMood={vi.fn()}
      familyColors={{}}
      modeLoading={{ balance: true, bold: true }}
    />);

    expect(modeButton('balance')).toHaveAttribute('aria-busy', 'true');
    expect(modeButton('bold')).toHaveAttribute('aria-busy', 'true');
    expect(modeButton('smooth')).not.toHaveAttribute('aria-busy');
  });

  it('preserves no-match status while another mode is selected and lets the user retry it', () => {
    const onSelectMood = vi.fn();
    const { rerender } = render(<ModeSelector
      layerModes={emptyModes}
      selectedMood="bold"
      onSelectMood={onSelectMood}
      familyColors={{}}
      modeStatuses={{ bold: 'no-match' }}
    />);
    rerender(<ModeSelector
      layerModes={emptyModes}
      selectedMood="smooth"
      onSelectMood={onSelectMood}
      familyColors={{}}
      modeStatuses={{ bold: 'no-match', smooth: 'loading' }}
    />);

    const bold = modeButton('bold');
    expect(bold).toHaveAttribute('data-mode-status', 'no-match');
    expect(bold).toHaveAttribute('title', 'No compatible bold layer right now. Select to try again.');
    expect(bold).toBeEnabled();
    click(bold);
    expect(onSelectMood).toHaveBeenCalledWith('bold');
  });

  it('keeps technical errors retryable and separate from a no-match result', () => {
    const onSelectMood = vi.fn();
    render(<ModeSelector
      layerModes={emptyModes}
      selectedMood="balance"
      onSelectMood={onSelectMood}
      familyColors={{}}
      modeStatuses={{ bold: 'error', smooth: 'no-match' }}
    />);

    const bold = modeButton('bold');
    expect(bold).toHaveAttribute('data-mode-status', 'error');
    expect(bold).toHaveAttribute('title', "Couldn't load bold layer. Select to retry.");
    click(bold);
    expect(onSelectMood).toHaveBeenCalledWith('bold');
    expect(modeButton('smooth')).toHaveAttribute('data-mode-status', 'no-match');
  });

  it('preserves the Wild beta lock and locked-card tap protection', () => {
    const onSelectMood = vi.fn();
    const { rerender } = render(<ModeSelector
      layerModes={emptyModes}
      selectedMood="balance"
      onSelectMood={onSelectMood}
      familyColors={{}}
      disabledMoodReasons={{ wild: 'Wild is being tuned.' }}
    />);

    const wild = modeButton('wild');
    expect(wild).toBeDisabled();
    expect(wild).toHaveAttribute('title', 'Wild is being tuned.');
    click(wild);
    expect(onSelectMood).not.toHaveBeenCalled();

    rerender(<ModeSelector
      layerModes={emptyModes}
      selectedMood="balance"
      onSelectMood={onSelectMood}
      familyColors={{}}
      locked
      consumeLockedTap
    />);
    click(modeButton('bold'));
    expect(onSelectMood).not.toHaveBeenCalled();
  });
});
