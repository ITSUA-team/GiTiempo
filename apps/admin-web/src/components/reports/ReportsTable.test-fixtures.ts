import { defineComponent } from 'vue';

export const SelectStub = defineComponent({
  props: {
    modelValue: {
      default: undefined,
      type: [String, Number, Boolean, null],
    },
    optionLabel: {
      default: 'label',
      type: String,
    },
    optionValue: {
      default: 'value',
      type: String,
    },
    options: {
      default: () => [],
      type: Array,
    },
    placeholder: {
      default: undefined,
      type: String,
    },
  },
  emits: ['update:modelValue'],
  computed: {
    resolvedLabel(): string | undefined {
      const options = this.options as Record<string, unknown>[];
      const match = options.find(
        (option) => option?.[this.optionValue] === this.modelValue,
      );

      return (
        (match?.[this.optionLabel] as string | undefined) ?? this.placeholder
      );
    },
  },
  template: '<div data-testid="select-stub">{{ resolvedLabel }}</div>',
});
