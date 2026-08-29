export default function SectionHeader({ title, icon: Icon, action, onAction }) {
  return (
    <div className="flex items-center justify-between px-4 mt-7 mb-3">
      <h2 className="font-display font-extrabold text-lg tracking-tight flex items-center gap-2">
        {Icon && <Icon className="w-4 h-4 text-primary" />}
        {title}
      </h2>
      {action && <button onClick={onAction} className="text-xs text-muted-foreground hover:text-foreground transition-colors">{action}</button>}
    </div>
  );
}
