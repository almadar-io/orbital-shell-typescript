import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { Textarea } from '../Textarea';
import { Input } from '../Input';
import { ActivationBlock } from '../../../components/core/molecules/ActivationBlock';

describe('multi-line fields take the field radius', () => {
  it('Textarea', () => {
    const { container } = render(<Textarea placeholder="Ask" />);
    const el = container.querySelector('textarea');
    expect(el?.className).toContain('rounded-field');
    expect(el?.className).not.toContain('rounded-interactive');
  });

  it('Input in textarea mode', () => {
    const { container } = render(<Input type="textarea" placeholder="Note" />);
    expect(container.querySelector('textarea')?.className).toContain('rounded-field');
  });

  it('ActivationBlock warm-up box', () => {
    const { container } = render(<ActivationBlock question="What would you call it?" />);
    expect(container.querySelector('textarea')?.className).toContain('rounded-field');
  });

  it('control: a one-line Input keeps the interactive radius', () => {
    const { container } = render(<Input placeholder="Search" />);
    expect(container.querySelector('input')?.className).toContain('rounded-interactive');
  });
});
