interface Props {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  label?: string;
}

export function Switch({ checked, onChange, disabled = false, label }: Props) {
  return (
    <label
      className="switch"
      title={label ?? (checked ? "Active" : "Inactive")}
      style={{ cursor: disabled ? "not-allowed" : "pointer" }}
    >
      <input
        type="checkbox"
        role="switch"
        aria-label={label ?? (checked ? "Active" : "Inactive")}
        checked={checked}
        disabled={disabled}
        onChange={e => onChange(e.target.checked)}
      />
      <span className="switch-track" />
    </label>
  );
}
