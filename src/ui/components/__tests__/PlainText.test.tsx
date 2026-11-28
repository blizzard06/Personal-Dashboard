import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { PlainText, splitLinks } from '../PlainText';

describe('PlainText', () => {
  it('links only http/https URLs and strips trailing punctuation', () => {
    expect(splitLinks('see https://example.com/a. and javascript:alert(1)')).toEqual([
      'see ', { href: 'https://example.com/a', text: 'https://example.com/a' }, '. and javascript:alert(1)',
    ]);
  });

  it('renders markup as text, never HTML', () => {
    render(
      <MantineProvider env="test">
        <PlainText text={'<img src=x onerror=alert(1)> http://ok.test'} />
      </MantineProvider>,
    );
    expect(screen.getByText(/<img src=x onerror=alert\(1\)>/)).toBeInTheDocument();
    expect(document.querySelector('img')).toBeNull();
    const link = screen.getByRole('link');
    expect(link).toHaveAttribute('href', 'http://ok.test/');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });
});
