import { mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import { describe, expect, it } from 'vitest';
import { nextTick } from 'vue';
import ClearFiltersButton from './ClearFiltersButton.vue';

describe('ClearFiltersButton', () => {
  it.each([false, true])('restores focus after keyboard activation (search disabled: %s)', async (disabled) => {
    const wrapper = mount({
      components: { ClearFiltersButton },
      data: () => ({ active: true, disabled }),
      template: `<div data-filter-surface>
        <input id="first"><input data-filter-search :disabled="disabled">
        <ClearFiltersButton v-if="active" @clear="active = false" />
      </div>`,
    }, { attachTo: document.body, global: { plugins: [PrimeVue] } });
    const button = wrapper.get('button');
    expect(button.text()).toBe('Clear filters');
    expect(button.attributes('type')).toBe('button');
    expect(button.classes()).toContain('p-button-text');
    expect(button.classes()).toContain('focus-visible:outline-brand');
    button.element.focus();
    await button.trigger('click');
    await nextTick();
    expect(wrapper.find('button').exists()).toBe(false);
    expect(document.activeElement).toBe(wrapper.get(disabled ? '#first' : '[data-filter-search]').element);
    wrapper.unmount();
  });

  it('emits once and respects a disabled guard', async () => {
    const wrapper = mount(ClearFiltersButton, { global: { plugins: [PrimeVue] } });
    await wrapper.get('button').trigger('click');
    await wrapper.setProps({ disabled: true });
    await wrapper.get('button').trigger('click');
    expect(wrapper.emitted('clear')).toEqual([[]]);
  });

  it('keeps the shared text variant by default', () => {
    const wrapper = mount(ClearFiltersButton, { global: { plugins: [PrimeVue] } });
    const button = wrapper.get('button');
    expect(button.classes()).toContain('text-brand');
    expect(button.classes()).not.toContain('border-divider');
    expect(button.classes()).not.toContain('bg-surface-primary');
    expect(button.classes()).toContain('rounded-sm');
    const icon = button.find('svg');
    expect(icon.exists()).toBe(true);
    expect(icon.attributes('aria-hidden')).toBe('true');
    expect(icon.classes()).toContain('size-4');
    expect(icon.classes()).toContain('text-brand');
  });

  it('renders the outlined variant for surfaces that request it', () => {
    const wrapper = mount(ClearFiltersButton, {
      props: { outlined: true },
      global: { plugins: [PrimeVue] },
    });
    const button = wrapper.get('button');
    expect(button.classes()).toContain('border-divider');
    expect(button.classes()).toContain('bg-surface-primary');
    expect(button.classes()).toContain('rounded-[6px]');
    expect(button.classes()).toContain('sm:h-[38px]');
    expect(button.classes()).toContain('min-h-[44px]');
    expect(button.classes()).not.toContain('text-brand');
    expect(button.text()).toBe('Clear filters');
    const icon = button.find('svg');
    expect(icon.exists()).toBe(true);
    expect(icon.attributes('aria-hidden')).toBe('true');
    expect(icon.classes()).toContain('size-4');
    expect(icon.classes()).toContain('text-text-dark');
  });
});
