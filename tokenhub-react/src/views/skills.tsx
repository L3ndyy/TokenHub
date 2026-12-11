'use client';

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { clsx } from 'clsx';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Search, ChevronDown, ChevronUp, Download, RefreshCw, FolderPlus, FileArchive, Star } from 'lucide-react';
import { useToast } from '@/components/ui/toaster';

type Skill = {
  name: string;
  desc: string;
  installed: boolean;
  fav?: boolean;
  new?: boolean;
};

type SkillGroup = {
  id: string;
  name: string;
  total: number;
  installed: number;
  new: number;
};

const SKILL_GROUPS: SkillGroup[] = [
  { id: 'dev', name: 'Разработка', total: 12, installed: 9, new: 3 },
  { id: 'docs', name: 'Тексты и документы', total: 7, installed: 7, new: 0 },
  { id: 'data', name: 'Данные и таблицы', total: 5, installed: 2, new: 3 },
  { id: 'design', name: 'Дизайн и вёрстка', total: 6, installed: 4, new: 2 },
];

const SKILLS: Record<string, Skill[]> = {
  dev: [
    { name: 'TypeScript строгая типизация', desc: 'Строгие типы без any', installed: true, fav: true },
    { name: 'React хуки best practices', desc: 'Правила использования хуков', installed: true },
    { name: 'API дизайн REST/GraphQL', desc: 'Проектирование API', installed: true, new: true },
    { name: 'Docker для разработки', desc: 'Контейнеризация приложений', installed: false, new: true },
    { name: 'PostgreSQL оптимизация', desc: 'Индексы и запросы', installed: false },
    { name: 'Git workflow', desc: 'Конвенции коммитов и PR', installed: true },
    { name: 'Тестирование Vitest', desc: 'Unit и integration тесты', installed: false, new: true },
  ],
  docs: [
    { name: 'Markdown документация', desc: 'Писать красивые README', installed: true },
    { name: 'API документация OpenAPI', desc: 'Спецификация и генерация', installed: true },
    { name: 'Техническое письмо', desc: 'Структурирование текстов', installed: true },
  ],
  data: [
    { name: 'Pandas анализ данных', desc: 'DataFrame операции', installed: true },
    { name: 'SQL запросы оптимизация', desc: 'EXPLAIN и индексы', installed: false, new: true },
    { name: 'Визуализация Charts.js', desc: 'Графики и дашборды', installed: false, new: true },
  ],
  design: [
    { name: 'Tailwind CSS утилиты', desc: 'Быстрая вёрстка', installed: true },
    { name: 'Design tokens', desc: 'Цвета, отступы, типографика', installed: true, new: true },
    { name: 'Motion анимации', desc: 'Framer Motion паттерны', installed: false, new: true },
  ],
};

export function SkillsView() {
  const [search, setSearch] = useState('');
  const [favOnly, setFavOnly] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({
    dev: true,
    docs: true,
    data: true,
    design: true,
  });
  const { addToast } = useToast();

  const totalSkills = SKILL_GROUPS.reduce((sum, g) => sum + g.total, 0);
  const installedSkills = SKILL_GROUPS.reduce((sum, g) => sum + g.installed, 0);

  const toggleGroup = (id: string) => {
    setExpandedGroups(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const filteredGroups = SKILL_GROUPS.filter(g =>
    g.name.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Скиллы</h1>
          <p className="text-[var(--muted)]">Готовые наборы инструкций для OpenCode</p>
        </div>
        <Badge variant="info">{installedSkills} из {totalSkills}</Badge>
      </div>

      {/* Catalog status */}
      <Card>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="font-medium">Каталог установлен</h3>
            <p className="text-sm text-[var(--muted)]">папка скиллов OpenCode</p>
          </div>
          <Badge variant="success">готово</Badge>
        </div>
        <div className="flex flex-wrap gap-3">
          <Button onClick={() => addToast({ title: 'Устанавливаю все скиллы...', type: 'info' })}>
            <Download className="size-4 mr-2" />
            Установить все
          </Button>
          <Button variant="outline" onClick={() => addToast({ title: 'Обновляю установленные...', type: 'info' })}>
            <RefreshCw className="size-4 mr-2" />
            Обновить установленные
          </Button>
          <Button variant="outline" onClick={() => addToast({ title: 'Открываю папку...', type: 'info' })}>
            <FolderPlus className="size-4 mr-2" />
            Открыть папку
          </Button>
          <Button variant="ghost" onClick={() => addToast({ title: 'Добавить скилл...', type: 'info' })}>
            <FileArchive className="size-4 mr-2" />
            Добавить
          </Button>
        </div>
        <p className="text-sm text-[var(--muted)] mt-4">
          Новый скилл — папка с SKILL.md. Перетащите её в окно: TokenHub скопирует файлы и не попросит перезапуска.
        </p>
      </Card>

      {/* By category */}
      <Card>
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <h3 className="font-medium">По назначению</h3>
            <Badge variant="secondary">разделы свёрнуты</Badge>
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
          {filteredGroups.map((group) => {
            const skills = SKILLS[group.id as keyof typeof SKILLS] || [];
            const filteredSkills = skills.filter(s =>
              (!favOnly || s.fav) &&
              s.name.toLowerCase().includes(search.toLowerCase())
            );
            if (filteredSkills.length === 0 && search) return null;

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
                        {group.total} скиллов · установлено {group.installed}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {group.new > 0 && <Badge variant="info">{group.new} новых</Badge>}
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
                        {filteredSkills.map((skill, i) => (
                          <motion.div
                            key={skill.name}
                            initial={{ opacity: 0, x: -20 }}
                            animate={{ opacity: 1, x: 0 }}
                            transition={{ delay: i * 0.03 }}
                            className="flex items-start gap-3 p-3 rounded-lg hover:bg-[var(--card-hover)] transition-colors"
                          >
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2">
                                <p className="font-medium">{skill.name}</p>
                                {skill.new && <Badge variant="info" className="text-xs">новый</Badge>}
                                {skill.fav && <Star className="size-4 text-yellow-500 fill-current" />}
                              </div>
                              <p className="text-sm text-[var(--muted)] mt-0.5">{skill.desc}</p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {skill.installed ? (
                                <Badge variant="success" className="text-xs">установлен</Badge>
                              ) : (
                                <Button variant="ghost" size="sm" onClick={() => addToast({ title: `Устанавливаю ${skill.name}...`, type: 'info' })}>
                                  Установить
                                </Button>
                              )}
                              <Button variant="ghost" size="icon" onClick={() => addToast({ title: `${skill.fav ? 'Убрано из' : 'Добавлено в'} избранное`, type: 'info' })}>
                                <Star className={clsx('size-4', skill.fav ? 'fill-current text-yellow-500' : 'text-[var(--muted)]')} />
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
        </div>
      </Card>
    </div>
  );
}