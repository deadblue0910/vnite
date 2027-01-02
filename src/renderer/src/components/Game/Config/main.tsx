import React from 'react'
import { useTranslation } from 'react-i18next'
import { AddCollectionDialog } from '~/components/dialog/AddCollectionDialog'
import { Button } from '~/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '~/components/ui/dropdown-menu'
import { cn } from '~/utils'
import { useGameDetailStore } from '../store'
import { CollectionMenu } from './CollectionMenu'
import { ManageMenu } from './ManageMenu'

export function Config({ gameId }: { gameId: string }): React.JSX.Element {
  const { t } = useTranslation('game')

  const [isAddCollectionDialogOpen, setIsAddCollectionDialogOpen] = React.useState(false)
  const openInformationDialog = useGameDetailStore((s) => s.openInformationDialog)
  const openPropertiesDialog = useGameDetailStore((state) => state.openPropertiesDialog)

  return (
    <>
      <Button
        variant="thirdary"
        size={'icon'}
        className="non-draggable w-[40px] h-[40px]"
        title={t('detail.metadataEditor.title')}
        onClick={() => openInformationDialog('basic')}
      >
        <span className={cn('icon-[mdi--square-edit-outline] w-4 h-4')}></span>
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="thirdary" size={'icon'} className="non-draggable w-[40px] h-[40px]">
            <span className={cn('icon-[mdi--settings-outline] w-4 h-4')}></span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="mr-5 w-44">
          <CollectionMenu
            gameId={gameId}
            openAddCollectionDialog={() => setIsAddCollectionDialogOpen(true)}
          />
          <ManageMenu
            gameId={gameId}
            openInformationEditorDialog={() => openInformationDialog('basic')}
          />
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => openPropertiesDialog()}>
            <div>{t('detail.config.properties')}</div>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {isAddCollectionDialogOpen && (
        <AddCollectionDialog gameIds={[gameId]} setIsOpen={setIsAddCollectionDialogOpen} />
      )}
    </>
  )
}
