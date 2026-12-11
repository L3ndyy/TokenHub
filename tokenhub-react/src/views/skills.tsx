'use client';

import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { clsx } from 'clsx';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Search, ChevronDown, ChevronUp, Download, RefreshCw, FolderPlus, FileArchive, Star } from 'lucide-react';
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
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Скиллы</h1>
          <p className="text-[var(--muted)]">Готовые наборы инструкций для OpenCode</p>
        </div>
        <Badge variant="info">{loading ? 'Загрузка…' : `${installedSkills} из ${totalSkills}`}</Badge>
      </div>

      {error && (
        <Card className="border-[var(--danger)] bg-[var(--danger-bg)]">
          <div className="flex items-center justify-between gap-4">
            <p className="text-sm text-[var(--danger)]">Не удалось получить данные: {error}</p>
            <Button variant="outline" size="sm" onClick={reload}>Повторить</Button>
          </div>
        </Card>
      )}

      {/* Catalog status */}
      <Card>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="font-medium">Каталог</h3>
            <p className="text-sm text-[var(--muted)]">папка скиллов OpenCode</p>
          </div>
          <Badge variant={installedSkills === totalSkills && totalSkills > 0 ? 'success' : 'secondary'}>
            {totalSkills === 0 ? 'пусто' : installedSkills === totalSkills ? 'готово' : `${totalSkills - installedSkills} не установлено`}
          </Badge>
        </div>
        <div className="flex flex-wrap gap-3">
          <Button onClick={handleInstallAll} loading={busy} disabled={busy}>
            <Download className="size-4 mr-2" />
            Установить все
          </Button>
          <Button variant="outline" onClick={handleRefresh} disabled={busy}>
            <RefreshCw className={clsx('size-4 mr-2', busy && 'animate-spin')} />
            Обновить установленные
          </Button>
          <Button variant="outline" onClick={handleOpenFolder}>
            <FolderPlus className="size-4 mr-2" />
            Открыть папку
          </Button>
          <Button
            variant="ghost"
            onClick={() => addToast({ title: 'Добавить скилл', description: 'Используйте «Импортировать скилл из папки» в разделе «Быстрый запуск»', type: 'info' })}
          >
            <FileArchive className="size-4 mr-2" />
            Добавить
          </Button>
        </div>
        <p className="text-sm text-[var(--muted)] mt-4">
          Новый скилл — папка с SKILL.md. Импортируйте её в разделе «Быстрый запуск» — TokenHub скопирует файлы и не попросит перезапуска.
        </p>
      </Card>

      {/* By category */}
      <Card>
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <h3 className="font-medium">По назначению</h3>
            <Badge variant="secondary">{groups.reduce((sum, g) => sum + g.skills.length, 0)} скиллов</Badge>
          </div>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={favOnly}
              onChange={(e) => setFavOnly(e.target.checked)}
              className="w-4 h-4 rounded border-[var(--border)] bg-[var(--bg)] text-[var(--accent)] focus:ring-[var(--accent)]"
            />
            <span className="text-sm text-[var(--muted)]">Только избранные</span>
          </label>
        </div>

        <div className="relative mb-4">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-[var(--muted)]" />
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
              <motion.div key={group.id} className="border border-[var(--border)] rounded-xl overflow-hidden">
                <button
                  onClick={() => toggleGroup(group.id)}
                  className="w-full p-4 flex items-center justify-between hover:bg-[var(--card-hover)] transition-colors"
                >
                  <div className="flex items-center gap-3">
                    <motion.span
                      animate={{ rotate: isExpanded ? 90 : 0 }}
                      transition={{ duration: 0.2 }}
                    >
                      <ChevronDown className="size-5 text-[var(--muted)]" />
                    </motion.span>
                    <div>
                      <p className="font-medium">{group.name}</p>
                      <p className="text-sm text-[var(--muted)]">
                        {group.skills.length} скиллов · установлено {installedInGroup}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {newInGroup > 0 && <Badge variant="info">{newInGroup} новых</Badge>}
                    <motion.span
                      animate={{ rotate: isExpanded ? 180 : 0 }}
                      transition={{ duration: 0.2 }}
                    >
                      <ChevronDown className="size-4 text-[var(--muted)]" />
                    </motion.span>
                  </div>
                </button>

                <AnimatePresence>
                  {isExpanded && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      className="border-t border-[var(--border)] overflow-hidden"
                    >
                      <div className="p-4 space-y-3">
                        {groupSkills.map((skill, i) => (
                          <motion.div
                            key={skill.id}
                            initial={{ opacity: 0, x: -20 }}
                            animate={{ opacity: 1, x: 0 }}
                            transition={{ delay: i * 0.03 }}
                            className="flex items-start gap-3 p-3 rounded-lg hover:bg-[var(--card-hover)] transition-colors"
                          >
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2">
                                <p className="font-medium">{skillName(skill)}</p>
                                {skill.isNew && !skill.installed && <Badge variant="info" className="text-xs">новый</Badge>}
                                {skill.favorite && <Star className="size-4 text-yellow-500 fill-current" />}
                              </div>
                              <p className="text-sm text-[var(--muted)] mt-0.5">{skill.description}</p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {skill.installed ? (
                                <Badge variant="success" className="text-xs">установлен</Badge>
                              ) : (
                                <Button variant="ghost" size="sm" onClick={() => handleInstall(skill)}>
                                  Установить
                                </Button>
                              )}
                              <Button variant="ghost" size="icon" onClick={() => handleToggleFavorite(skill)} aria-label="Избранное">
                                <Star className={clsx('size-4', skill.favorite ? 'fill-current text-yellow-500' : 'text-[var(--muted)]')} />
                              </Button>
                            </div>
                          </motion.div>
                        ))}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.div>
            );
          })}

          {!loading && skills.length === 0 && (
            <div className="p-12 text-center text-[var(--muted)]">
              <FileArchive className="size-12 mx-auto mb-4 opacity-50" />
              <p>Скиллов пока нет — обновите каталог из панели.</p>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
