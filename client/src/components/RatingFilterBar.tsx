interface RatingFilterBarProps {
  filterRating: number;
  onFilterChange: (rating: number) => void;
}

export function RatingFilterBar({
  filterRating,
  onFilterChange,
}: RatingFilterBarProps) {
  return (
    <div className="rating-filter-bar">
      <span className="filter-label">Filter:</span>
      <button
        className={`filter-btn ${filterRating === 0 ? "active" : ""}`}
        onClick={() => onFilterChange(0)}
      >
        All
      </button>
      {[1, 2, 3, 4, 5].map((r) => (
        <button
          key={r}
          className={`filter-btn ${filterRating === r ? "active" : ""}`}
          onClick={() => onFilterChange(r)}
        >
          {r}+
        </button>
      ))}
    </div>
  );
}
