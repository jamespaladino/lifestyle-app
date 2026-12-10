// The reader's library, for screens deep in the tree that need it occasionally (such as a conversation offering to
// compare a book with others the reader has read) without passing it through every component on the way.
import { createContext, useContext } from 'react'
import type { Entry } from './library'

export const LibraryContext = createContext<Entry[]>([])
export const useLibrary = () => useContext(LibraryContext)
