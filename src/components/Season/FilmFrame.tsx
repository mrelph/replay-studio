import { useEffect, useRef, useState } from 'react'
import { Film } from 'lucide-react'
import { createClipThumbnailLoader } from '@/components/Clips/clipThumbnails'

const loaders = new Map<string, ReturnType<typeof createClipThumbnailLoader>>()

export default function FilmFrame({ url, time }: { url: string, time: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const [image, show] = useState<string>()
  useEffect(() => {
    if (!url || !ref.current) return
    let load = loaders.get(url)
    if (!load) {
      if (loaders.size >= 12) loaders.delete(loaders.keys().next().value!)
      load = createClipThumbnailLoader(url)
      loaders.set(url, load)
    }
    return load(ref.current, time, show)
  }, [url, time])
  return <div ref={ref} className="grid aspect-video w-full place-items-center overflow-hidden bg-surface-sunken text-text-tertiary">
    {image ? <img src={image} className="size-full object-cover" alt="" /> : <Film size={22} />}
  </div>
}
