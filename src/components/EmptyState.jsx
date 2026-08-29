export default function EmptyState({ title, subtitle, icon: Icon }) {
  return (
    <div className="text-center py-12 px-4">
      {Icon && <Icon className="w-8 h-8 mx-auto text-muted-foreground mb-2" />}
      <p className="font-semibold">{title}</p>
      {subtitle && <p className="text-sm text-muted-foreground mt-1">{subtitle}</p>}
    </div>
  );
}
