import { AVATAR_IDS } from "../lib/avatars";
export function AvatarPicker({ value, onPick }: { value?: string; onPick: (v: string | undefined) => void }) {
  return (
    <div>
      <div className="grid grid-cols-5 gap-2.5" role="radiogroup" aria-label="Choose a profile icon">
        {AVATAR_IDS.map((id) => {
          const v = `avatar:${id}`; const active = value === v;
          return (
            <button key={id} type="button" role="radio" aria-checked={active} onClick={() => onPick(active ? undefined : v)}
              className={`relative rounded-full overflow-hidden aspect-square ring-2 transition-[transform,box-shadow] duration-200 active:scale-95 ${active ? "ring-cyanx scale-[1.04]" : "ring-white/10 hover:ring-white/30"}`}>
              <img src={`/avatars/${id}.webp`} alt="" className="w-full h-full object-cover" loading="lazy" />
              {active && <span className="absolute inset-0 bg-cyanx/15" aria-hidden />}
            </button>
          );
        })}
      </div>
      <p className="text-xs text-mist/60 mt-2">Icons live inside the app — picking one stores no image in the database, just your choice.</p>
    </div>
  );
}
