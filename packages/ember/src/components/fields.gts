// The input or the output of an action as a list of plain text fields.
//
// Each value comes from an agent or from a service. It is data, never markup: the template
// binds it as text, and this addon has no `htmlSafe` and no triple curlies for such a value.
import type { TOC } from '@ember/component/template-only'
import type { Field } from '../format.ts'

export const BiscuitFields: TOC<{
  Element: HTMLDListElement
  Args: { fields: readonly Field[] }
}> = <template>
  <dl class="biscuit-fields" ...attributes>
    {{#each @fields key="name" as |field|}}
      <div class="biscuit-fields__row">
        <dt class="biscuit-fields__name">{{field.name}}</dt>
        <dd
          class="biscuit-fields__value {{if field.isStructured 'biscuit-fields__value--structured'}}"
          data-biscuit-field={{field.name}}
        >
          {{#if field.isLong}}
            <span class="biscuit-value" data-biscuit-preview={{field.name}}>{{field.preview}}</span>
            <details class="biscuit-fields__more" data-biscuit-more={{field.name}}>
              <summary>Show the full value of {{field.name}} ({{field.text.length}} characters)</summary>
              <span class="biscuit-value" data-biscuit-full={{field.name}}>{{field.text}}</span>
            </details>
          {{else}}
            <span class="biscuit-value">{{field.text}}</span>
          {{/if}}
        </dd>
      </div>
    {{/each}}
  </dl>
</template>
