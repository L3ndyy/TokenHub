'use client';

import { useState } from 'react';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Search, ChevronDown, Download, RefreshCw, FolderPlus, FileArchive, Star } from 'lucide-react';
import { useToast } from '@/components/ui/toaster';
import { installSkill, openSkillsFolder, panelSync, toggleFavoriteSkill, type SkillEntry } from '@/lib/api';
import { useSkills } from '@/lib/hooks';

interface SkillGroup {
  id: string;
  name: string;
  skills: SkillEntry[];
}

function skillName(skill: SkillEntry): string {
  return skill.title || skill.name || skill.id;
}

export function SkillsView() {
  const [search, setSearch] = useState('');
  const [favOnly, setFavOnly] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({ installed: true, available: true });
  const [busy, setBusy] = useState(false);
  const { addToast } = useToast();

  const { data, loading, error, reload } = useSkills();
  const skills = data ?? [];

  const totalSkills = skills.length;
  const installedSkills = skills.filter((s) => s.installed).length;

  const groups: SkillGroup[] = [
    { id: 'installed', name: 'Установленные', skills: skills.filter((s) => s.installed) },
    { id: 'available', name: 'Доступные в панели', skills: skills.filter((s) => !s.installed) },
  ];

  const needle = search.trim().toLowerCase();
  const matches = (skill: SkillEntry) =>
    (!favOnly || skill.favorite) &&
    (!needle ||
      skillName(skill).toLowerCase().includes(needle) ||
      (skill.description || '').toLowerCase().includes(needle));

  const toggleGroup = (id: string) => {
    setExpandedGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleInstall = async (skill: SkillEntry) => {
    try {
      const path = await installSkill(skill.id);
      addToast({ title: `Установлен: ${skillName(skill)}`, description: path, type: 'success' });
      reload();
    } catch (err) {
      addToast({ title: 'Не удалось установить', description: (err as Error).message, type: 'error' });
    }
  };

  const handleInstallAll = async () => {
    const pending = skills.filter((s) => !s.installed);
    if (pending.length === 0) {
      addToast({ title: 'Все скиллы уже установлены', type: 'info' });
      return;
    }
    setBusy(true);
    let ok = 0;
    for (const skill of pending) {
      try {
        await installSkill(skill.id);
        ok += 1;
      } catch {
        /* продолжаем со следующим */
      }
    }
    setBusy(false);
    addToast({ title: 'Установка завершена', description: `Установлено ${ok} из ${pending.length}`, type: ok === pending.length ? 'success' : 'warning' });
    reload();
  };

  const handleRefresh = async () => {
    setBusy(true);
    try {
      await panelSync();
      reload();
      addToast({ title: 'Каталог обновлён', type: 'success' });
    } catch (err) {
      addToast({ title: 'Не удалось обновить', description: (err as Error).message, type: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleOpenFolder = async () => {
    try {
      await openSkillsFolder();
    } catch (err) {
      addToast({ title: 'Не удалось открыть папку', description: (err as Error).message, type: 'error' });
    }
  };

  const handleToggleFavorite = async (skill: SkillEntry) => {
    try {
      await toggleFavoriteSkill(skill.id, !skill.favorite);
      reload();
    } catch (err) {
      addToast({ title: 'Не удалось изменить избранное', description: (err as Error).message, type: 'error' });
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold engrave">Скиллы</h1>
          <p className="text-[13px] text-[var(--muted)]">Готовые наборы инструкций для OpenCode</p>
        </div>
        <span className="mono shrink-0 text-xs text-[var(--muted)] tabular-nums">
          {loading ? 'загрузка…' : `${installedSkills} из ${totalSkills}`}
        </span>
      </div>

      {error && (
        <Card className="border-[var(--danger-bd)] bg-[var(--danger-bg)]">
          <div className="flex items-center justify-between gap-4">
            <p className="text-[13px] text-[var(--danger)]">Не удалось получить данные: {error}</p>
            <Button variant="outline" size="sm" onClick={reload}>Повторить</Button>
          </div>
        </Card>
      )}

      {/* Catalog status */}
      <Card>
        <div className="mb-4 flex items-center justify-between gap-4">
          <div>
            <h3 className="engrave text-[13px] font-medium text-[var(--text-2)]">Каталог</h3>
            <p className="text-[13px] text-[var(--muted)]">папка скиллов OpenCode</p>
          </div>
          <span className="inline-flex shrink-0 items-center gap-2 text-xs text-[var(--text-2)]">
            <span
              className={cn('led size-1.5 rounded-full', installedSkills === totalSkills && totalSkills > 0 ? 'bg-[var(--ok)]' : 'bg-[var(--muted)]')}
              aria-hidden
            />
            {totalSkills === 0 ? 'пусто' : installedSkills === totalSkills ? 'готово' : `${totalSkills - installedSkills} не установлено`}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={handleInstallAll} loading={busy} disabled={busy}>
            <Download className="mr-2 size-4" strokeWidth={1.5} />
            Установить все
          </Button>
          <Button variant="outline" onClick={handleRefresh} disabled={busy}>
            <RefreshCw className={cn('mr-2 size-4', busy && 'animate-spin')} strokeWidth={1.5} />
            Обновить установленные
          </Button>
          <Button variant="outline" onClick={handleOpenFolder}>
            <FolderPlus className="mr-2 size-4" strokeWidth={1.5} />
            Открыть папку
          </Button>
          <Button
            variant="ghost"
            onClick={() => addToast({ title: 'Добавить скилл', description: 'Используйте «Импортировать скилл из папки» в разделе «Быстрый запуск»', type: 'info' })}
          >
            <FileArchive className="mr-2 size-4" strokeWidth={1.5} />
            Добавить
          </Button>
        </div>
        <p className="mt-4 text-[13px] text-[var(--muted)]">
          Новый скилл — папка с SKILL.md. Импортируйте её в разделе «Быстрый запуск» — TokenHub скопирует файлы и не попросит перезапуска.
        </p>
      </Card>

      {/* By category */}
      <Card>
        <div className="mb-4 flex items-center justify-between gap-4">
          <div className="flex items-baseline gap-2">
            <h3 className="engrave text-[13px] font-medium text-[var(--text-2)]">По назначению</h3>
            <span className="mono text-xs text-[var(--muted)] tabular-nums">{groups.reduce((sum, g) => sum + g.skills.length, 0)} скиллов</span>
          </div>
          <label className="flex shrink-0 cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={favOnly}
              onChange={(e) => setFavOnly(e.target.checked)}
              className="size-4 rounded border-[var(--border)] bg-[var(--bg)] text-[var(--accent)] focus:ring-[var(--accent)]"
            />
            <span className="text-[13px] text-[var(--muted)]">Только избранные</span>
          </label>
        </div>

        <div className="relative mb-4">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--muted)]" strokeWidth={1.5} />
          <Input
            placeholder="Поиск по скиллам"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-10"
          />
        </div>

        <div className="space-y-2">
          {groups.map((group) => {
            const groupSkills = group.skills.filter(matches);
            if (groupSkills.length === 0 && (needle || favOnly)) return null;
            const installedInGroup = group.skills.filter((s) => s.installed).length;
            const newInGroup = group.skills.filter((s) => s.isNew && !s.installed).length;
            const isExpanded = expandedGroups[group.id];

            return (
              <div key={group.id} className="overflow-hidden rounded-xl border border-[var(--hairline)]">
                <button
                  type="button"
                  onClick={() => toggleGroup(group.id)}
                  className="flex w-full items-center justify-between gap-4 p-4 transition-colors duration-[120ms] ease-out hover:bg-[var(--card-hover)]"
                >
                  <div className="flex items-center gap-3">
                    <ChevronDown
                      className={cn('size-[18px] shrink-0 text-[var(--muted)] transition-transform duration-[120ms] ease-out', isExpanded && 'rotate-90')}
                      strokeWidth={1.5}
                    />
                    <div className="text-left">
                      <p className="font-medium">{group.name}</p>
                      <p className="mono text-xs text-[var(--muted)] tabular-nums">
                        {group.skills.length} скиллов · установлено {installedInGroup}
                      </p>
                    </div>
                  </div>
                  {newInGroup > 0 && <span className="mono shrink-0 text-xs text-[var(--muted)] tabular-nums">{newInGroup} новых</span>}
                </button>

                {isExpanded && (
                  <div className="border-t border-[var(--hairline)] p-4">
                    <div className="space-y-2">
                      {groupSkills.map((skill) => (
                        <div
                          key={skill.id}
                          className="flex items-start gap-3 rounded-lg p-3 transition-colors duration-[120ms] ease-out hover:bg-[var(--card-hover)]"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <p className="font-medium">{skillName(skill)}</p>
                              {skill.isNew && !skill.installed && <span className="mono text-xs text-[var(--muted)]">новый</span>}
                              {skill.favorite && <Star className="size-4 fill-current text-[var(--text)]" strokeWidth={1.5} />}
                            </div>
                            <p className="mt-0.5 text-[13px] text-[var(--muted)]">{skill.description}</p>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            {skill.installed ? (
                              <span className="inline-flex items-center gap-1.5 text-xs text-[var(--text-2)]">
                                <span className="led size-1.5 rounded-full bg-[var(--ok)]" aria-hidden />
                                установлен
                              </span>
                            ) : (
                              <Button variant="ghost" size="sm" onClick={() => handleInstall(skill)}>
                                Установить
                              </Button>
                            )}
                            <Button variant="ghost" size="icon" onClick={() => handleToggleFavorite(skill)} aria-label="Избранное">
                              <Star className={cn('size-4', skill.favorite ? 'fill-current text-[var(--text)]' : 'text-[var(--muted)]')} strokeWidth={1.5} />
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          {!loading && skills.length === 0 && (
            <div className="py-8 text-center">
              <p className="text-[13px] text-[var(--muted)]">Скиллов пока нет — обновите каталог из панели.</p>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
