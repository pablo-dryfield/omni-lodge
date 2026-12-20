export const centeredReportSelect = {
  label: { display: 'block', width: '100%', textAlign: 'center' as const },
  input: { textAlign: 'center' as const, paddingInline: '2rem' },
  option: { justifyContent: 'center', textAlign: 'center' as const },
  groupLabel: { textAlign: 'center' as const },
};

export const centeredReportMultiSelect = {
  ...centeredReportSelect,
  pillsList: { justifyContent: 'center', alignItems: 'center' },
  inputField: { textAlign: 'center' as const },
};

export const centeredReportInput = {
  label: { display: 'block', width: '100%', textAlign: 'center' as const },
  input: { textAlign: 'center' as const },
};
