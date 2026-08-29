export default function SectionEmpty({ message, actionLabel, onAction }) {
  return (
    <div className="px-4 py-6 text-center animate-fade-in">
      <p className="text-sm text-muted-foreground">{message}</p>
      {actionLabel && onAction && (
        <button onClick={onAction} className="text-xs text-primary mt-2 font-medium hover:underline">
          {actionLabel}
        </button>
      )}
    </div>
  );
}
