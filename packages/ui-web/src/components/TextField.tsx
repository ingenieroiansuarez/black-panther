import { useId, type InputHTMLAttributes } from "react";
import { cx } from "../cx";

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id"> {
  label: string;
  hint?: string;
  /** Translated validation message. When set the field is marked invalid. */
  error?: string;
  /** Translated "Required"/"Optional" marker shown next to the label. */
  requirementLabel?: string;
  multiline?: false;
}

export function TextField({
  label,
  hint,
  error,
  requirementLabel,
  className,
  required,
  ...rest
}: TextFieldProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cx("bp-field", error && "bp-field--invalid", className)}>
      <label className="bp-field__label" htmlFor={id}>
        {label}
        {requirementLabel ? <span className="bp-field__req"> ({requirementLabel})</span> : null}
      </label>
      <input
        {...rest}
        id={id}
        required={required}
        className="bp-field__input"
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
      />
      {hint ? (
        <p id={hintId} className="bp-field__hint">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="bp-field__error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
