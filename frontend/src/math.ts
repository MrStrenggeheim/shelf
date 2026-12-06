import katex from 'katex';
import 'katex/dist/katex.min.css';

/** Shared by reading and preview; authored HTML is sanitized before this runs. */
export function typesetMath(blocks: HTMLElement[]) {
  const macros = {};
  for (const block of blocks) {
    if (!block.isConnected) continue;
    const source = block.textContent || '';
    block.dataset.texSource = source;
    try {
      katex.render(source, block, {
        displayMode: block.classList.contains('display'),
        output: 'htmlAndMathml',
        throwOnError: true,
        trust: false,
        maxExpand: 1000,
        maxSize: 20,
        macros,
      });
      block.dataset.mathRendered = 'true';
    } catch (error) {
      // Keep the original formula readable and expose the actual parse error.
      block.textContent = source;
      block.classList.add('math-error');
      block.title = error instanceof Error ? error.message : 'Invalid math expression';
      block.setAttribute('role', 'note');
      block.dataset.mathRendered = 'error';
    }
  }
}
