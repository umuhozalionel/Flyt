"use client"

import { MapPin, Pencil, Plus, Ruler } from "lucide-react"
import { useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { Dialog } from "@/components/ui/dialog"
import { Field, Input, Select } from "@/components/ui/input"
import { Table, TBody, Td, Th, THead, Tr } from "@/components/ui/table"
import * as api from "@/lib/api"
import { useT } from "@/lib/i18n"
import type { Place, PlaceDistance } from "@/lib/types"
import { useLive } from "@/lib/use-live"
import { errorText, useOps } from "./ops-context"
import { Card, LoadError, Loading, PageHeader, PlatformOnly } from "./ops-ui"
import { ArchiveAction, ArchivedBadge, useShowArchived } from "./record-actions"

/** Places riders can pick, and the road distance between each pair (fares use these). Platform admins only. */
export function PlacesScreen() {
  const t = useT()
  const { isPlatform } = useOps()
  const { data, error } = useLive(api.getPlaces, ["places"])
  const [editing, setEditing] = useState<Place | "new">()
  const [distance, setDistance] = useState<Partial<PlaceDistance> | true>()
  const [search, setSearch] = useState("")
  const archived = useShowArchived("places")
  const names = useMemo(() => new Map((data?.places ?? []).map((place) => [place.id, place.name])), [data])
  if (!isPlatform) return <PlatformOnly />
  if (error && !data) return <LoadError error={error} />
  if (!data) return <Loading />
  const sortedPlaces = data.places.filter(archived.visible).sort((a, b) => a.name.localeCompare(b.name))
  const query = search.trim().toLowerCase()
  const rows = data.distances
    .map((row) => ({ ...row, fromName: names.get(row.from) ?? row.from, toName: names.get(row.to) ?? row.to }))
    .filter((row) => !query || row.fromName.toLowerCase().includes(query) || row.toName.toLowerCase().includes(query))
    .sort((a, b) => a.fromName.localeCompare(b.fromName) || a.toName.localeCompare(b.toName))
  const pairs = (data.places.length * (data.places.length - 1)) / 2

  return (
    <>
      <PageHeader
        title={t("places.title")}
        detail={t("places.detail")}
        action={
          <Button className="min-h-11" onClick={() => setEditing("new")}>
            <Plus className="size-4" aria-hidden /> {t("places.add")}
          </Button>
        }
      />
      <div className="mb-3 flex justify-end">{archived.toggle}</div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <Card title={t("places.list", { count: data.places.length })}>
          <Table className="min-w-[420px]">
            <THead>
              <tr>
                <Th>{t("places.name")}</Th>
                <Th>{t("places.position")}</Th>
                <Th className="text-right">{t("ops.settings.action")}</Th>
              </tr>
            </THead>
            <TBody>
              {sortedPlaces.map((place) => (
                <Tr key={place.id}>
                  <Td>
                    <span className="flex items-center gap-2 font-semibold">
                      <MapPin className="size-4 text-foreground" aria-hidden /> {place.name} <ArchivedBadge at={place.archivedAt} />
                    </span>
                  </Td>
                  <Td className="tabular-nums text-muted-foreground">{place.lat != null && place.lng != null ? `${place.lat.toFixed(4)}, ${place.lng.toFixed(4)}` : t("places.noPosition")}</Td>
                  <Td className="text-right">
                    <span className="inline-flex flex-wrap justify-end gap-1">
                      {!place.archivedAt && (
                        <Button variant="ghost" className="min-h-11" aria-label={t("places.editLabel", { name: place.name })} onClick={() => setEditing(place)}>
                          <Pencil className="size-4" aria-hidden /> {t("common.edit")}
                        </Button>
                      )}
                      <ArchiveAction kind="place" id={place.id} name={place.name} archivedAt={place.archivedAt} />
                    </span>
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </Card>
        <Card
          title={t("places.distances", { count: data.distances.length, pairs })}
          action={
            <Button variant="outline" className="min-h-11" onClick={() => setDistance(true)}>
              <Ruler className="size-4" aria-hidden /> {t("places.setDistance")}
            </Button>
          }
        >
          <Field id="distance-search" label={t("places.search")} className="mb-3">
            <Input id="distance-search" type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
          </Field>
          <Table className="min-w-[420px]">
            <THead>
              <tr>
                <Th>{t("places.from")}</Th>
                <Th>{t("places.to")}</Th>
                <Th className="text-right">{t("places.km")}</Th>
                <Th className="text-right">{t("ops.settings.action")}</Th>
              </tr>
            </THead>
            <TBody>
              {rows.map((row) => (
                <Tr key={`${row.from}-${row.to}`}>
                  <Td>{row.fromName}</Td>
                  <Td>{row.toName}</Td>
                  <Td className="text-right tabular-nums">{row.km.toFixed(1)}</Td>
                  <Td className="text-right">
                    <Button variant="ghost" className="min-h-11" aria-label={t("places.editDistanceLabel", { from: row.fromName, to: row.toName })} onClick={() => setDistance(row)}>
                      <Pencil className="size-4" aria-hidden /> {t("common.edit")}
                    </Button>
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
          {rows.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">{t("places.noDistances")}</p>}
          <p className="mt-3 text-xs text-muted-foreground">{t("places.distanceNote")}</p>
        </Card>
      </div>
      {editing && <PlaceDialog place={editing === "new" ? undefined : editing} onClose={() => setEditing(undefined)} />}
      {distance && <DistanceDialog places={sortedPlaces} start={distance === true ? {} : distance} onClose={() => setDistance(undefined)} />}
    </>
  )
}

function PlaceDialog({ place, onClose }: { place?: Place; onClose: () => void }) {
  const t = useT()
  const { toast } = useOps()
  const [name, setName] = useState(place?.name ?? "")
  const [lat, setLat] = useState(place?.lat?.toString() ?? "")
  const [lng, setLng] = useState(place?.lng?.toString() ?? "")
  const [busy, setBusy] = useState(false)
  return (
    <Dialog title={place ? t("places.editTitle") : t("places.add")} description={t("places.positionHint")} onClose={onClose} closeLabel={t("common.close")}>
      <form
        className="flex flex-col gap-3"
        onSubmit={async (event) => {
          event.preventDefault()
          setBusy(true)
          try {
            await api.savePlace({ id: place?.id, name: name.trim(), lat: Number(lat), lng: Number(lng) })
            toast(t("places.saved"))
            onClose()
          } catch (caught) {
            toast(errorText(caught, t("ops.actionFailed")))
          } finally {
            setBusy(false)
          }
        }}
      >
        <Field id="place-name" label={t("places.name")}>
          <Input id="place-name" required maxLength={60} value={name} onChange={(event) => setName(event.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field id="place-lat" label={t("places.lat")}>
            <Input id="place-lat" required inputMode="decimal" placeholder="-1.9500" value={lat} onChange={(event) => setLat(event.target.value)} />
          </Field>
          <Field id="place-lng" label={t("places.lng")}>
            <Input id="place-lng" required inputMode="decimal" placeholder="30.0600" value={lng} onChange={(event) => setLng(event.target.value)} />
          </Field>
        </div>
        {!place && <p className="text-xs text-muted-foreground">{t("places.newNote")}</p>}
        <div className="mt-2 flex justify-end gap-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>
            {t("ops.form.cancel")}
          </Button>
          <Button type="submit" className="min-h-11" disabled={busy || !name.trim() || !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng)) || !lat || !lng}>
            {busy ? t("common.saving") : t("places.save")}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function DistanceDialog({ places, start, onClose }: { places: Place[]; start: Partial<PlaceDistance>; onClose: () => void }) {
  const t = useT()
  const { toast } = useOps()
  const [from, setFrom] = useState(start.from ?? places[0]?.id ?? "")
  const [to, setTo] = useState(start.to ?? places[1]?.id ?? "")
  const [km, setKm] = useState(start.km?.toString() ?? "")
  const [busy, setBusy] = useState(false)
  const value = Number(km)
  const valid = from && to && from !== to && Number.isFinite(value) && value > 0 && value <= 100
  return (
    <Dialog title={t("places.setDistance")} description={t("places.distanceDetail")} onClose={onClose} closeLabel={t("common.close")}>
      <form
        className="flex flex-col gap-3"
        onSubmit={async (event) => {
          event.preventDefault()
          if (!valid) return
          setBusy(true)
          try {
            await api.setDistance(from, to, Math.round(value * 10) / 10)
            toast(t("places.distanceSaved"))
            onClose()
          } catch (caught) {
            toast(errorText(caught, t("ops.actionFailed")))
          } finally {
            setBusy(false)
          }
        }}
      >
        <Field id="distance-from" label={t("places.from")}>
          <Select id="distance-from" value={from} onChange={(event) => setFrom(event.target.value)} disabled={Boolean(start.from)}>
            {places.map((place) => (
              <option key={place.id} value={place.id}>
                {place.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="distance-to" label={t("places.to")}>
          <Select id="distance-to" value={to} onChange={(event) => setTo(event.target.value)} disabled={Boolean(start.to)}>
            {places.map((place) => (
              <option key={place.id} value={place.id}>
                {place.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="distance-km" label={t("places.km")} hint={t("places.kmHint")}>
          <Input id="distance-km" required inputMode="decimal" value={km} onChange={(event) => setKm(event.target.value)} />
        </Field>
        {from === to && <p className="text-sm text-destructive">{t("places.samePlace")}</p>}
        <div className="mt-2 flex justify-end gap-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>
            {t("ops.form.cancel")}
          </Button>
          <Button type="submit" className="min-h-11" disabled={busy || !valid}>
            {busy ? t("common.saving") : t("places.save")}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
