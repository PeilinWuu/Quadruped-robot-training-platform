export function FireRuaHeroTitle() {
  return (
    <div className="fr-title-artwork" aria-label="Fire-RUA animated title">
      <picture>
        <source media="(prefers-reduced-motion: reduce)" srcSet="/assets/fire-rua-hero-title.jpg" />
        <img
          className="fr-title-img"
          src="/assets/fire-rua-hero-title.gif"
          alt="Fire-RUA: Animated Unitree Go2 with dorsal fire extinguisher responding to burning letter A"
          draggable={false}
        />
      </picture>
      <h1 className="fr-sr-only">Fire-RUA</h1>
    </div>
  )
}
