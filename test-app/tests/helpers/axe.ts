// The axe audit of what a test rendered, with axe-core directly.
import axe from 'axe-core'

/**
 * Runs axe on the test root. Returns one line for each violation: `[]` is a pass.
 *
 * Three rules are off, because they judge the page and not a component: the test page has no
 * landmark and no `h1`, and a component cannot know the heading level around it.
 */
export async function axeViolations(): Promise<string[]> {
  const root = document.querySelector('#ember-testing')
  if (!root) throw new Error('No #ember-testing element.')
  // ember-qunit draws the test root at half size. A person sees the components at full size,
  // and the target-size rule measures what is drawn. So the audit runs at full size.
  const element = root as HTMLElement
  const before = element.style.cssText
  element.style.transform = 'none'
  element.style.width = '100%'
  element.style.height = '100%'
  try {
    return await audit(element)
  } finally {
    element.style.cssText = before
  }
}

async function audit(root: HTMLElement): Promise<string[]> {
  const results = await axe.run(root, {
    runOnly: {
      type: 'tag',
      values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'],
    },
    rules: {
      region: { enabled: false },
      'page-has-heading-one': { enabled: false },
      'heading-order': { enabled: false },
    },
  })
  return results.violations.flatMap(violation =>
    violation.nodes.map(node => `${violation.id}: ${node.html.slice(0, 160)}`),
  )
}
